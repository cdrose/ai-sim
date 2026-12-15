import { Vec2 } from '../utils/Vec2.js';

// 8 absolute world directions: N, NE, E, SE, S, SW, W, NW
export const DIR_OFFSETS = [[0,-1],[1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1]];

// Action index for a step of (sign(dx), sign(dy)), or -1 for no movement.
export function actionToward(dx, dy) {
  const sx = Math.sign(dx), sy = Math.sign(dy);
  return DIR_OFFSETS.findIndex(([ox, oy]) => ox === sx && oy === sy);
}

// Chebyshev distance: tiles to walk when diagonal moves cost the same as straight ones.
export const cheb = (dx, dy) => Math.max(Math.abs(dx), Math.abs(dy));

// Number of 45° steps between two direction indices (0 = straight on, 4 = reverse).
export const turnSteps = (a, b) => { const d = Math.abs(a - b) % 8; return Math.min(d, 8 - d); };

export class Creature {
  // When true, the creature's observation gets a sixth channel marking the tile
  // straight ahead (its last move's direction). Set per species before the
  // species' agent is first created, since it changes the network's input.
  static observeHeading = false;

  constructor(x, y, world) {
    this.world = world;
    // Logical tile position (integer grid coords)
    this.tileX = Math.floor(x / world.tileSize);
    this.tileY = Math.floor(y / world.tileSize);
    // Pixel position snapped to tile centre for rendering
    this.pos = new Vec2(
      (this.tileX + 0.5) * world.tileSize,
      (this.tileY + 0.5) * world.tileSize
    );
    this.targetTileX = this.tileX;
    this.targetTileY = this.tileY;
    this._moveDx = 0;
    this._moveDy = 0;
    this.isMoving = false;
    this.moveProgress = 0;
    this.moveDuration = 0.25; // seconds per tile; overridden by subclass
    this.turnTime = 0;        // extra seconds per 45° of change from the last move's direction (0 = off)
    this._moveDir = -1;       // direction index of the last move, -1 before the first
    this._stepDuration = this.moveDuration; // duration of the current (or just-finished) move
    // Unit direction of last/current move — reserved for future momentum reward
    this.velX = 0;
    this.velY = 0;
    this.energy = 100;
    this.maxEnergy = 100;
    this.age = 0;
    this.alive = true;
    this.brain = null;
    this.agent = null;
    this.lastState = null;      // Float32Array observed at the last decision
    this.lastAction = null;
    this._lastPotential = 0;    // shaping potential Φ(lastState)
    this.deathPenalty = -1.0;   // terminal reward when this creature dies
    this.deathCause = null;
    this._pendingState = null;  // observed by beginDecision, awaiting commitDecision
    this._pendingPotential = 0;
  }

  // Direction indicator for renderer — angle of last move in radians
  get facing() { return Math.atan2(this.velY, this.velX); }

  getState() { return this._observe(7); }

  // The local view: 5 channels (terrain, food, herbivores, predators, own energy),
  // plus the heading channel when the species observes it.
  _observe(view) {
    const heading = this.constructor.observeHeading;
    return this.world.getLocalGrid(this.tileX, this.tileY, view, heading ? 6 : 5, {
      energyFraction: this.energy / this.maxEnergy,
      heading: heading && this._moveDir >= 0 ? DIR_OFFSETS[this._moveDir] : null,
    });
  }

  applyAction(action) {
    const [dx, dy] = DIR_OFFSETS[action];
    const tx = this.tileX + dx;
    const ty = this.tileY + dy;

    this._stepDuration = this.moveDuration;
    if (tx >= 0 && tx < this.world.gridW && ty >= 0 && ty < this.world.gridH) {
      // Turning costs time: momentum makes changing direction slower than carrying on.
      if (this._moveDir >= 0) this._stepDuration += this.turnTime * turnSteps(this._moveDir, action);
      this._moveDir = action;
      this.targetTileX = tx;
      this.targetTileY = ty;
      const len = Math.hypot(dx, dy);
      this.velX = dx / len;
      this.velY = dy / len;
      this._moveDx = dx;
      this._moveDy = dy;
    } else {
      // OOB — stay at current tile; still run the move timer to enforce decision cadence
      this.targetTileX = this.tileX;
      this.targetTileY = this.tileY;
      this.velX = 0;
      this.velY = 0;
      this._moveDx = 0;
      this._moveDy = 0;
    }
    this.isMoving = true;
    this.moveProgress = 0;
  }

  step(dt) {
    if (!this.alive) return;
    this.age += dt;
    this.energy -= dt * (this.energyDrain || 2);
    if (this.energy <= 0) { this.die('starved'); return; }

    if (!this.isMoving) return;

    this.moveProgress += dt / this._stepDuration;
    if (this.moveProgress >= 1.0) {
      this.tileX = this.targetTileX;
      this.tileY = this.targetTileY;
      const ts = this.world.tileSize;
      this.pos.x = (this.tileX + 0.5) * ts;
      this.pos.y = (this.tileY + 0.5) * ts;
      this.moveProgress = 1.0;
      this.isMoving = false;
    } else {
      const ts = this.world.tileSize;
      this.pos.x = (this.tileX + this.moveProgress * this._moveDx + 0.5) * ts;
      this.pos.y = (this.tileY + this.moveProgress * this._moveDy + 0.5) * ts;
    }
  }

  // Reward for events at the tile just arrived on (eating, attacking, terrain).
  // May change the world (e.g. consume food), so it runs before the next observation.
  computeReward() { return 0; }

  // Shaping potential Φ(s) of the current state. The learner receives
  // γΦ(s') − Φ(s) on each step, which guides it toward goals without
  // changing which policy is optimal (potential-based reward shaping).
  // It must depend only on what the creature can observe.
  potential() { return 0; }

  // Kill this creature and record the terminal transition for its last action,
  // so the learner sees that dying ends all future reward.
  die(cause) {
    if (!this.alive) return;
    this.alive = false;
    this.deathCause = cause;
    this.world.onEvent?.('death', this, { cause });
    if (this.lastState !== null && this.agent) {
      // Φ(terminal) = 0, so the shaping term on the final step is −Φ(s).
      const reward = this.deathPenalty - this._lastPotential;
      this.agent.remember(this.lastState, this.lastAction, reward, null, true);
    }
    this.lastState = null;
  }

  // Decision phase 1: if the creature has arrived at a tile, resolve the move
  // that just finished (events, reward, transition) and observe the new state.
  // Returns that state, or null when the creature is not ready to decide.
  // Split from commitDecision so a simulation can batch every creature's
  // action selection into one network call.
  beginDecision() {
    if (!this.alive || this.isMoving) return null;

    const agent = this.agent;
    // Resolve the outcome of the move that just finished first, so the
    // observation below reflects the world after it (e.g. food already eaten).
    const eventReward = this.lastState !== null ? this.computeReward() : 0;

    const state = this.getState();
    const potential = this.potential();

    if (this.lastState !== null && agent) {
      // One decision spans one move, so discount over the move's duration.
      const discount = agent.discountFor(this._stepDuration);
      const shaping = discount * potential - this._lastPotential;
      agent.remember(this.lastState, this.lastAction, eventReward + shaping, state, false, discount);
    }

    this._pendingState = state;
    this._pendingPotential = potential;
    return state;
  }

  // Decision phase 2: act on the state observed by beginDecision.
  commitDecision(action) {
    if (!this.alive || this._pendingState === null) return;
    this.lastState = this._pendingState;
    this._lastPotential = this._pendingPotential;
    this.lastAction = action;
    this._pendingState = null;
    this.applyAction(action);
  }

  // What the creature can see: creatures of other kinds and food inside its
  // view window, as offsets from its own tile. Expert policies use only this
  // (plus their own energy), so they get exactly the information the learner gets.
  _scanView(radius) {
    const herbs = [], preds = [], foods = [];
    for (const c of this.world.creatures) {
      if (!c.alive || c === this) continue;
      const dx = c.tileX - this.tileX, dy = c.tileY - this.tileY;
      if (Math.abs(dx) > radius || Math.abs(dy) > radius) continue;
      (c.type === 'herbivore' ? herbs : preds).push({ dx, dy, c });
    }
    for (let dx = -radius; dx <= radius; dx++) {
      for (let dy = -radius; dy <= radius; dy++) {
        const tile = this.world.getTile(this.tileX + dx, this.tileY + dy);
        if (tile && tile.food > 0) foods.push({ dx, dy });
      }
    }
    return { herbs, preds, foods };
  }

  _inBounds(dx, dy) {
    const x = this.tileX + dx, y = this.tileY + dy;
    return x >= 0 && x < this.world.gridW && y >= 0 && y < this.world.gridH;
  }

  // Exploration with a persistent heading (straight lines cover far more ground
  // than a random walk); turns when blocked by the edge or occasionally at random.
  _exploreAction(turnProb = 0.03) {
    if (this._heading === undefined || Math.random() < turnProb) {
      this._heading = Math.floor(Math.random() * 8);
    }
    for (let tries = 0; tries < 8; tries++) {
      const [ox, oy] = DIR_OFFSETS[this._heading];
      if (this._inBounds(ox, oy)) return this._heading;
      this._heading = Math.floor(Math.random() * 8);
    }
    return this._heading;
  }

  think() {
    const state = this.beginDecision();
    if (state === null) return;
    const numActions = (this.agent && this.agent.numActions) || 8;
    const action = this.agent
      ? this.agent.selectAction(state)
      : Math.floor(Math.random() * numActions);
    this.commitDecision(action);
  }
}
