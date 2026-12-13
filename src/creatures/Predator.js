import { Creature, actionToward, cheb, DIR_OFFSETS } from './Creature.js';
import { DQNAgent } from '../ai/DQNAgent.js';

const VIEW = 13;                       // observation window (tiles)
const VIEW_RADIUS = Math.floor(VIEW / 2);
const HUNGRY_FRAC = 0.8;               // hunts (and seeks prey) below this energy fraction

// Reward scale. Rewards are not clipped, so these are the values the learner sees.
// The kill is the main signal; there is deliberately no per-step reward for
// merely being near prey, which made shadowing prey worth more than catching it.
export const PRED_REWARDS = {
  kill: 1.0,
  missedAttack: -0.05,
  death: -1.0,         // terminal: starved
  crowd: -0.05,        // more than 2 other predators within 8 tiles
  danger: -0.2,
  // Potential Φ = shapingK × (shapingReach − distance to nearest visible prey), when hungry.
  shapingK: 0.05,
  shapingReach: 9,
};

export class Predator extends Creature {
  // Shared brain for the species, created on first use so the TF.js backend
  // can be chosen before any model is built. Assign to replace it.
  static _agent = null;
  static get agent() {
    return (this._agent ??= new DQNAgent({ gridSize: VIEW, numChannels: 5, numActions: 8, bufferSize: 10000 }));
  }
  static set agent(a) { this._agent = a; }

  // Tunable weights for expertAction (see there).
  static expertParams = { groupWeight: 1, shadowDist: 3 };

  constructor(x, y, world) {
    super(x, y, world);
    this.type = 'predator';
    this.energyDrain = 1.5;
    this.maxEnergy = 150;
    this.energy = 150;
    this.moveDuration = 0.18; // ~5.5 tiles/second (faster than herbivore)
    this.attackCooldown = 0;  // seconds before another attack after a miss (0 = every move)
    this._cooldownLeft = 0;
    this.agent = Predator.agent;
    this.deathPenalty = PRED_REWARDS.death;
  }

  getState() {
    return this.world.getLocalGrid(this.tileX, this.tileY, VIEW, 5, {
      energyFraction: this.energy / this.maxEnergy,
    });
  }

  get hungry() { return this.energy < this.maxEnergy * HUNGRY_FRAC; }

  // Nearest living herbivore inside the observation window (by tile), or null.
  _nearestVisiblePrey() {
    let best = null;
    let bestDist = Infinity;
    for (const c of this.world.creatures) {
      if (c.type !== 'herbivore' || !c.alive) continue;
      const dx = c.tileX - this.tileX;
      const dy = c.tileY - this.tileY;
      if (Math.abs(dx) > VIEW_RADIUS || Math.abs(dy) > VIEW_RADIUS) continue;
      const d = Math.hypot(dx, dy);
      if (d < bestDist) { bestDist = d; best = c; }
    }
    return best ? { prey: best, dist: bestDist } : null;
  }

  // Hand-written reference policy (used as a baseline, never for training):
  // chase the nearest visible herbivore when hungry, otherwise wander.
  heuristicAction() {
    const nearest = this.hungry ? this._nearestVisiblePrey() : null;
    const a = nearest
      ? actionToward(nearest.prey.tileX - this.tileX, nearest.prey.tileY - this.tileY)
      : -1;
    return a >= 0 ? a : Math.floor(Math.random() * 8);
  }

  // Near-optimal hand-written benchmark, limited to the creature's own view.
  //  - hungry: chase the visible herbivore with the best distance / catch-odds
  //    trade-off (attack odds fall with the size of the prey's group);
  //  - sated: stay within a few tiles of visible prey so the hunt starts at once
  //    when hunger returns;
  //  - no prey in view: explore with a persistent heading.
  expertAction(params = Predator.expertParams) {
    const { herbs } = this._scanView(VIEW_RADIUS);
    if (herbs.length === 0) return this._exploreAction();
    const P = params;

    let target = null, bestCost = Infinity;
    for (const h of herbs) {
      let group = 0; // herbivores within 5 tiles of the prey, itself included (as in computeReward)
      for (const o of herbs) if (Math.hypot(o.dx - h.dx, o.dy - h.dy) <= 5) group++;
      const catchOdds = 1 / (1 + group * 0.4);
      const cost = cheb(h.dx, h.dy) + P.groupWeight / catchOdds;
      if (cost < bestCost) { bestCost = cost; target = h; }
    }

    const d = cheb(target.dx, target.dy);
    if (this.hungry || d > P.shadowDist) {
      const a = actionToward(target.dx, target.dy);
      if (a >= 0) return a; // −1: prey on this very tile; any move keeps it within reach
      return Math.floor(Math.random() * 8);
    }

    // Sated and close: drift around without closing in.
    let best = -1, bestScore = -Infinity;
    for (let a = 0; a < 8; a++) {
      const [ox, oy] = DIR_OFFSETS[a];
      if (!this._inBounds(ox, oy)) continue;
      const nd = cheb(target.dx - ox, target.dy - oy);
      const score = -Math.abs(nd - P.shadowDist) + Math.random() * 0.5;
      if (score > bestScore) { bestScore = score; best = a; }
    }
    return best >= 0 ? best : this._exploreAction();
  }

  potential() {
    if (!this.hungry) return 0;
    const nearest = this._nearestVisiblePrey();
    return nearest ? PRED_REWARDS.shapingK * (PRED_REWARDS.shapingReach - nearest.dist) : 0;
  }

  step(dt) {
    if (this._cooldownLeft > 0) this._cooldownLeft -= dt;
    super.step(dt);
  }

  computeReward() {
    const R = PRED_REWARDS;
    let reward = 0;

    if (this.hungry && this._cooldownLeft <= 0) {
      const nearest = this._nearestVisiblePrey();
      // Attack range: within 1.5 tiles (pixel distance, prey may be mid-move)
      if (nearest && nearest.prey.pos.distTo(this.pos) < this.world.tileSize * 1.5) {
        const prey = nearest.prey;
        const groupSize = this.world.getCreaturesNear(prey.pos.x, prey.pos.y, 50)
          .filter(c => c.type === 'herbivore' && c.alive).length;
        const attackProb = 1 / (1 + groupSize * 0.4);
        if (Math.random() < attackProb) {
          prey.die('eaten');
          this.world.onEvent?.('kill', this);
          this.energy = Math.min(this.maxEnergy, this.energy + 80);
          reward += R.kill;
        } else {
          reward += R.missedAttack;
          this._cooldownLeft = this.attackCooldown;
        }
      }
    }

    const otherPreds = this.world.getCreaturesNear(this.pos.x, this.pos.y, 80)
      .filter(c => c !== this && c.type === 'predator' && c.alive);
    if (otherPreds.length > 2) reward += R.crowd;

    const tile = this.world.getTile(this.tileX, this.tileY);
    if (tile && tile.type === 2) reward += R.danger;

    return reward;
  }
}
