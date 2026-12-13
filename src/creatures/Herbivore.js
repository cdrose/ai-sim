import { Creature, actionToward, cheb, DIR_OFFSETS } from './Creature.js';
import { DQNAgent } from '../ai/DQNAgent.js';
import { DebugConsole } from '../ui/DebugConsole.js';

const VIEW = 13;                       // observation window (tiles)
const VIEW_RADIUS = Math.floor(VIEW / 2);
const HUNGRY_FRAC = 0.85;              // eats (and seeks food) below this energy fraction

// Reward scale. Rewards are not clipped, so these are the values the learner sees.
// Eating is the main signal; everything per-step is an order of magnitude smaller.
export const HERB_REWARDS = {
  eat: 0.5,            // × hungerFactor (1 when full … 2 when starving) → 0.5–1.0
  death: -1.0,         // terminal: starved or eaten
  predatorNear: -0.2,  // a predator within 5 tiles
  flock: 0.02,         // 1–5 herbivores within 5 tiles
  crowd: -0.02,        // 6+ herbivores within 5 tiles
  danger: -0.2,
  water: -0.1,
  // Potential Φ = shapingK × (shapingReach − distance to nearest visible food), when hungry.
  shapingK: 0.05,
  shapingReach: 9,     // > max distance inside the view (6√2 ≈ 8.5), so Φ > 0 whenever food is visible
};

export class Herbivore extends Creature {
  // Shared brain for the species, created on first use so the TF.js backend
  // can be chosen before any model is built. Assign to replace it.
  static _agent = null;
  static get agent() {
    return (this._agent ??= new DQNAgent({ gridSize: VIEW, numChannels: 5, numActions: 8, bufferSize: 20000 }));
  }
  static set agent(a) { this._agent = a; }

  // Tunable weights for expertAction (see there).
  static expertParams = {
    threatRadius: 7, threatWeight: 0.5, foodThreatWeight: 0.3,
    contestedCost: 3, satedFoodWeight: 1, coverRadius: 2, coverWeight: 0.5,
  };

  constructor(x, y, world) {
    super(x, y, world);
    this.type = 'herbivore';
    this.energyDrain = 3;
    this.moveDuration = 0.5; // 2 tiles/second
    this.agent = Herbivore.agent;
    this.deathPenalty = HERB_REWARDS.death;
  }

  getState() {
    return this.world.getLocalGrid(this.tileX, this.tileY, VIEW, 5, {
      energyFraction: this.energy / this.maxEnergy,
    });
  }

  get hungry() { return this.energy < this.maxEnergy * HUNGRY_FRAC; }

  // Nearest food tile inside the observation window as { dx, dy, dist }, or null.
  _nearestFood() {
    let best = null;
    for (let dx = -VIEW_RADIUS; dx <= VIEW_RADIUS; dx++) {
      for (let dy = -VIEW_RADIUS; dy <= VIEW_RADIUS; dy++) {
        const tile = this.world.getTile(this.tileX + dx, this.tileY + dy);
        if (tile && tile.food > 0) {
          const dist = Math.hypot(dx, dy);
          if (!best || dist < best.dist) best = { dx, dy, dist };
        }
      }
    }
    return best;
  }

  _nearestFoodDist() { return this._nearestFood()?.dist ?? null; }

  // Hand-written reference policy (used as a baseline, never for training):
  // flee a predator within 3 tiles, otherwise walk to the nearest visible
  // food when hungry, otherwise wander.
  heuristicAction() {
    let threat = null;
    for (const c of this.world.creatures) {
      if (c.type !== 'predator' || !c.alive) continue;
      const dx = c.tileX - this.tileX, dy = c.tileY - this.tileY;
      const d = Math.hypot(dx, dy);
      if (d <= 3 && (!threat || d < threat.d)) threat = { dx, dy, d };
    }
    let a = -1;
    if (threat) a = actionToward(-threat.dx, -threat.dy);
    else if (this.hungry) {
      const food = this._nearestFood();
      if (food) a = actionToward(food.dx, food.dy);
    }
    return a >= 0 ? a : Math.floor(Math.random() * 8);
  }

  // Near-optimal hand-written benchmark, limited to the creature's own view.
  // Scores each of the 8 moves:
  //  - food: Chebyshev distance to a chosen food tile, preferring food that no
  //    other visible herbivore is closer to and that is away from predators
  //    (pursued even when not hungry, so it is next to food when hunger starts);
  //  - danger: a steep penalty near visible predators (they are 2.8× faster,
  //    so distance and being one of many targets are the only defences);
  //  - cover: when a predator is visible, a bonus for being among other herbivores,
  //    which lowers attack odds and makes it less likely to be the nearest target;
  //  - no food or threat in view: explore with a persistent heading.
  expertAction(params = Herbivore.expertParams) {
    const { herbs, preds, foods } = this._scanView(VIEW_RADIUS);
    const P = params;
    const threat = (x, y) => {
      let t = 0;
      for (const p of preds) {
        const d = Math.hypot(x - p.dx, y - p.dy);
        if (d < P.threatRadius) t += (P.threatRadius - d) ** 2;
      }
      return t;
    };

    let target = null, bestCost = Infinity;
    for (const f of foods) {
      const mine = cheb(f.dx, f.dy);
      const contested = herbs.some(h => cheb(f.dx - h.dx, f.dy - h.dy) < mine);
      const cost = mine + (contested ? P.contestedCost : 0) + P.foodThreatWeight * threat(f.dx, f.dy);
      if (cost < bestCost) { bestCost = cost; target = f; }
    }
    if (!target && preds.length === 0) return this._exploreAction();

    let best = -1, bestScore = -Infinity;
    for (let a = 0; a < 8; a++) {
      const [ox, oy] = DIR_OFFSETS[a];
      if (!this._inBounds(ox, oy)) continue;
      let score = 0;
      if (target) score -= cheb(target.dx - ox, target.dy - oy) * (this.hungry ? 1 : P.satedFoodWeight);
      if (preds.length > 0) {
        score -= P.threatWeight * threat(ox, oy);
        let cover = 0;
        for (const h of herbs) if (cheb(h.dx - ox, h.dy - oy) <= P.coverRadius) cover++;
        score += P.coverWeight * Math.min(cover, 5);
      }
      score += Math.random() * 1e-3; // break ties
      if (score > bestScore) { bestScore = score; best = a; }
    }
    return best >= 0 ? best : this._exploreAction();
  }

  potential() {
    if (!this.hungry) return 0;
    const d = this._nearestFoodDist();
    return d === null ? 0 : HERB_REWARDS.shapingK * (HERB_REWARDS.shapingReach - d);
  }

  computeReward() {
    const R = HERB_REWARDS;
    let reward = 0;
    const tile = this.world.getTile(this.tileX, this.tileY);

    // Eat only when hungry — sated herbivores leave food for others.
    if (tile && tile.food > 0 && this.hungry) {
      const hungerFactor = 2 - (this.energy / this.maxEnergy);
      tile.food = 0;
      tile.foodTimer = 0;
      this.energy = Math.min(this.maxEnergy, this.energy + 30);
      reward += R.eat * hungerFactor;
      this.world.onEvent?.('eat', this);
      DebugConsole.log('EVENT',
        `HERB ate food  +${(R.eat * hungerFactor).toFixed(2)}  ` +
        `energy:${this.energy.toFixed(0)}  tile:(${this.tileX},${this.tileY})`);
    }

    const nearby = this.world.getCreaturesNear(this.pos.x, this.pos.y, 50);
    const sameSpecies = nearby.filter(c => c !== this && c.type === 'herbivore' && c.alive);
    if (sameSpecies.length > 0 && sameSpecies.length < 6) reward += R.flock;
    if (sameSpecies.length >= 6) reward += R.crowd;

    if (nearby.some(c => c.type === 'predator' && c.alive)) reward += R.predatorNear;

    if (tile && tile.type === 2) reward += R.danger;
    if (tile && tile.type === 1) reward += R.water;

    return reward;
  }
}
