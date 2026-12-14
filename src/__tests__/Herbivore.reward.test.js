import { describe, test, expect, beforeAll } from 'vitest';
import * as tf from '@tensorflow/tfjs';
import { Herbivore, HERB_REWARDS } from '../creatures/Herbivore.js';

// Builds a minimal world stub. All tile lookups return mutable objects
// stored in a map so mutations (e.g. tile.food = 0) persist and can be
// asserted on. tileSize=10, gridW/H=50.
// Creature at pixel (55, 55) → tileX=5, tileY=5 (snapped to tile centre).
function makeWorld({ foodAtCreature = false, predatorNearby = false } = {}) {
  const tileSize = 10;
  const tiles = {};

  const getTile = (tx, ty) => {
    const key = `${tx},${ty}`;
    if (!tiles[key]) {
      const hasFood = foodAtCreature && tx === 5 && ty === 5;
      tiles[key] = { type: 0, food: hasFood ? 1 : 0, foodTimer: 0 };
    }
    return tiles[key];
  };

  return {
    tileSize,
    gridW: 50,
    gridH: 50,
    getTile,
    getTileAt(wx, wy) {
      return getTile(Math.floor(wx / tileSize), Math.floor(wy / tileSize));
    },
    getCreaturesNear(_x, _y, _r) {
      if (!predatorNearby) return [];
      return [{ type: 'predator', alive: true, pos: { x: 55, y: 55 } }];
    },
    creatures: [],
  };
}

function makeHerbivore(world, energy = 50) {
  const h = new Herbivore(55, 55, world); // pixel pos → tileX=5, tileY=5
  h.energy = energy;
  h.maxEnergy = 100;
  return h;
}

describe('Herbivore.computeReward', () => {
  beforeAll(() => tf.ready());

  test('eating food when hungry yields positive reward', () => {
    const world = makeWorld({ foodAtCreature: true });
    const h = makeHerbivore(world, 50); // 50 < 85 → hungry
    expect(h.computeReward()).toBeGreaterThan(0);
  });

  test('eating food when hungry consumes the tile', () => {
    const world = makeWorld({ foodAtCreature: true });
    const h = makeHerbivore(world, 50);
    expect(world.getTile(5, 5).food).toBe(1);
    h.computeReward();
    expect(world.getTile(5, 5).food).toBe(0);
  });

  test('eating food when hungry restores energy', () => {
    const world = makeWorld({ foodAtCreature: true });
    const h = makeHerbivore(world, 50);
    h.computeReward();
    expect(h.energy).toBeGreaterThan(50);
  });

  test('eating when energy is near-full caps restored energy at maxEnergy', () => {
    const world = makeWorld({ foodAtCreature: true });
    const h = makeHerbivore(world, 75); // 75 + 30 would exceed maxEnergy
    h.computeReward();
    expect(h.energy).toBe(h.maxEnergy);
  });

  test('reward is higher when starving than when moderately hungry', () => {
    const starving = makeHerbivore(makeWorld({ foodAtCreature: true }), 10);
    const moderate = makeHerbivore(makeWorld({ foodAtCreature: true }), 60);
    expect(starving.computeReward()).toBeGreaterThan(moderate.computeReward());
  });

  test('no reward and no food consumption when sated', () => {
    const world = makeWorld({ foodAtCreature: true });
    const h = makeHerbivore(world, 95); // 95 > 85 → sated
    expect(h.computeReward()).toBe(0);
    expect(world.getTile(5, 5).food).toBe(1);
  });

  test('a nearby predator gives no direct reward (only death is penalised)', () => {
    const h = makeHerbivore(makeWorld({ predatorNearby: true }), 50);
    expect(h.computeReward()).toBeCloseTo(0, 5);
  });

  test('no food and no predator yields zero reward', () => {
    const h = makeHerbivore(makeWorld(), 50);
    expect(h.computeReward()).toBeCloseTo(0, 5);
  });

  test('eating outweighs any single step of shaping', () => {
    const maxShapingStep = HERB_REWARDS.shapingK * Math.SQRT2; // one diagonal step closer
    expect(HERB_REWARDS.eat).toBeGreaterThan(5 * maxShapingStep);
  });
});

describe('Herbivore.potential (food-seeking shaping)', () => {
  beforeAll(() => tf.ready());

  test('is zero when no food is visible', () => {
    expect(makeHerbivore(makeWorld(), 50).potential()).toBe(0);
  });

  test('is higher when nearer to visible food', () => {
    const world = makeWorld();
    world.getTile(5, 1).food = 1; // 4 tiles north of (5,5)
    const far = makeHerbivore(world, 50);
    const near = makeHerbivore(world, 50);
    near.tileY = 3; // 2 tiles from the food
    expect(near.potential()).toBeGreaterThan(far.potential());
  });

  test('seeing food never lowers the potential below having none in view', () => {
    const world = makeWorld();
    world.getTile(11, 11).food = 1; // corner of the 13×13 view — farthest visible
    expect(makeHerbivore(world, 50).potential()).toBeGreaterThan(0);
  });

  test('ignores food outside the observation window', () => {
    const world = makeWorld();
    world.getTile(5, 12).food = 1; // 7 tiles away — outside a 13×13 view
    expect(makeHerbivore(world, 50).potential()).toBe(0);
  });

  test('is zero when sated', () => {
    const world = makeWorld();
    world.getTile(5, 4).food = 1;
    expect(makeHerbivore(world, 95).potential()).toBe(0);
  });
});
