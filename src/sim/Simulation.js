import { Herbivore } from '../creatures/Herbivore.js';
import { Predator } from '../creatures/Predator.js';
import { Metrics } from './Metrics.js';

export const POLICIES = ['dqn', 'random', 'heuristic', 'expert'];

export const DEFAULT_SIM_CONFIG = {
  initialHerbs: 70,
  initialPreds: 16,
  minHerbs: 20,        // when the population drops below this…
  respawnHerbs: 20,    // …spawn this many near survivors
  minPreds: 5,
  respawnPreds: 5,
  spawnSpreadTiles: 40,
  // Per-species property overrides applied to each new creature,
  // e.g. { predator: { moveDuration: 0.4, attackCooldown: 1.5 } }
  creatures: {},
};

// One simulation tick = decide (batched per shared agent) → advance the world
// → collect metrics → remove the dead → respawn. Used by both the browser app
// and the headless runner, so both run exactly the same dynamics. Training is
// left to the caller (fire-and-forget per frame in the browser, at a fixed
// replay ratio in the headless runner).
export class Simulation {
  constructor(world, options = {}) {
    this.world = world;
    this.config = { ...DEFAULT_SIM_CONFIG, ...options.config };
    // Policy per species: 'dqn' (learning agent), or the baselines 'random',
    // 'heuristic' (simple rules) and 'expert' (near-optimal rules, same view as the learner)
    this.policy = { herbivore: 'dqn', predator: 'dqn', ...options.policy };
    for (const p of Object.values(this.policy)) {
      if (!POLICIES.includes(p)) throw new Error(`Unknown policy '${p}'`);
    }
    this.metrics = new Metrics();
    this.time = 0;
    world.onEvent = (type, creature, data) => this.metrics.onEvent(type, creature, data);
  }

  spawn(CreatureClass, x, y) {
    const c = new CreatureClass(x, y, this.world);
    Object.assign(c, this.config.creatures?.[c.type]);
    if (this.policy[c.type] !== 'dqn') c.agent = null; // baselines neither act nor learn via DQN
    this.world.addCreature(c);
    return c;
  }

  _randomPos() {
    const { gridW, gridH, tileSize } = this.world;
    return [Math.random() * gridW * tileSize, Math.random() * gridH * tileSize];
  }

  // Spawn near a random existing creature of the same type (keeps populations
  // spatially cohesive), or anywhere if none exist.
  spawnNear(CreatureClass, existing) {
    if (existing.length === 0) return this.spawn(CreatureClass, ...this._randomPos());
    const { gridW, gridH, tileSize } = this.world;
    const parent = existing[Math.floor(Math.random() * existing.length)];
    const spread = this.config.spawnSpreadTiles * tileSize;
    const x = Math.max(0, Math.min((gridW - 1) * tileSize, parent.pos.x + (Math.random() - 0.5) * 2 * spread));
    const y = Math.max(0, Math.min((gridH - 1) * tileSize, parent.pos.y + (Math.random() - 0.5) * 2 * spread));
    return this.spawn(CreatureClass, x, y);
  }

  populate() {
    for (let i = 0; i < this.config.initialHerbs; i++) this.spawn(Herbivore, ...this._randomPos());
    for (let i = 0; i < this.config.initialPreds; i++) this.spawn(Predator, ...this._randomPos());
  }

  // Every creature that has arrived at a tile resolves its move and observes;
  // then each shared agent picks actions for all of its creatures in one batch.
  decide() {
    const batches = new Map(); // agent → { creatures, states }
    const others = [];
    for (const c of [...this.world.creatures]) {
      const state = c.beginDecision();
      if (state === null) continue;
      if (this.policy[c.type] === 'dqn' && c.agent) {
        let b = batches.get(c.agent);
        if (!b) batches.set(c.agent, (b = { creatures: [], states: [] }));
        b.creatures.push(c);
        b.states.push(state);
      } else {
        others.push(c);
      }
    }
    for (const [agent, { creatures, states }] of batches) {
      const actions = agent.selectActions(states);
      creatures.forEach((c, i) => c.commitDecision(actions[i]));
    }
    for (const c of others) {
      const p = this.policy[c.type];
      const action = p === 'expert' && c.expertAction ? c.expertAction()
        : p === 'heuristic' && c.heuristicAction ? c.heuristicAction()
        : Math.floor(Math.random() * 8);
      c.commitDecision(action);
    }
  }

  tick(dt) {
    this.decide();
    this.world.step(dt);
    this.metrics.accumulate(this.world.creatures, dt);
    this.time += dt;

    this.world.creatures = this.world.creatures.filter(c => c.alive);
    const herbs = this.world.creatures.filter(c => c.type === 'herbivore');
    const preds = this.world.creatures.filter(c => c.type === 'predator');
    const cfg = this.config;
    if (herbs.length < cfg.minHerbs) {
      for (let i = 0; i < cfg.respawnHerbs; i++) this.spawnNear(Herbivore, herbs);
    }
    if (preds.length < cfg.minPreds) {
      for (let i = 0; i < cfg.respawnPreds; i++) this.spawnNear(Predator, preds);
    }
  }
}
