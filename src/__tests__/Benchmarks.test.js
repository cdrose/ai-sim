import { describe, test, expect, beforeAll } from 'vitest';
import * as tf from '@tensorflow/tfjs';
import { World, TileType } from '../world/World.js';
import { Simulation } from '../sim/Simulation.js';
import { PRESETS, getPreset, applyWorldPreset } from '../sim/presets.js';
import { Herbivore } from '../creatures/Herbivore.js';
import { Predator } from '../creatures/Predator.js';
import { Brain } from '../ai/Brain.js';
import { DIR_OFFSETS } from '../creatures/Creature.js';

// An empty grass world with no food, so each test places exactly what it needs.
function emptyWorld(w = 40, h = 40) {
  const world = new World(w, h, 10);
  world.init();
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
    world.tiles[x][y] = { type: TileType.GRASS, food: 0, foodTimer: 0 };
  }
  world.foodSources.clear();
  return world;
}

function place(world, Cls, tx, ty, props = {}) {
  const c = new Cls((tx + 0.5) * 10, (ty + 0.5) * 10, world);
  c.agent = null;
  Object.assign(c, props);
  world.addCreature(c);
  return c;
}

const step = (c, a) => DIR_OFFSETS[a];

describe('expert herbivore', () => {
  test('walks toward visible food when hungry', () => {
    const world = emptyWorld();
    world.addFood(24, 20);
    const h = place(world, Herbivore, 20, 20, { energy: 50 });
    // Any eastward step is equally fast (diagonals cost the same as straight moves)
    expect(step(h, h.expertAction())[0]).toBe(1);
  });

  test('moves away from an adjacent predator even with food behind it', () => {
    const world = emptyWorld();
    world.addFood(23, 20);
    const h = place(world, Herbivore, 20, 20, { energy: 80 });
    place(world, Predator, 21, 20);
    const [dx] = step(h, h.expertAction());
    expect(dx).toBe(-1);
  });

  test('ignores food outside its view and explores with a steady heading', () => {
    const world = emptyWorld();
    world.addFood(35, 35); // beyond the 6-tile view radius
    const h = place(world, Herbivore, 10, 10, { energy: 50 });
    const first = h.expertAction();
    expect(first).toBeGreaterThanOrEqual(0);
    expect(first).toBeLessThan(8);
    let same = 0;
    for (let i = 0; i < 20; i++) if (h.expertAction() === first) same++;
    expect(same).toBeGreaterThan(12); // persistent, not a random walk
  });
});

describe('expert predator', () => {
  test('chases visible prey when hungry', () => {
    const world = emptyWorld();
    const p = place(world, Predator, 20, 20, { energy: 50 });
    place(world, Herbivore, 20, 24);
    expect(step(p, p.expertAction())).toEqual([0, 1]);
  });

  test('returns a valid move when prey shares its tile', () => {
    const world = emptyWorld();
    const p = place(world, Predator, 20, 20, { energy: 50 });
    place(world, Herbivore, 20, 20);
    const a = p.expertAction();
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(8);
  });

  test('prefers an isolated herbivore to an equally close one in a group', () => {
    const world = emptyWorld();
    const p = place(world, Predator, 20, 20, { energy: 50 });
    place(world, Herbivore, 24, 20);                 // alone, to the east
    for (const [x, y] of [[16, 20], [15, 19], [15, 21], [16, 22]]) place(world, Herbivore, x, y); // herd to the west
    expect(step(p, p.expertAction())[0]).toBe(1);
  });
});

describe('predator attack cooldown', () => {
  test('a miss blocks further attacks until the cooldown has passed', () => {
    const world = emptyWorld();
    const p = place(world, Predator, 20, 20, { energy: 50, attackCooldown: 2 });
    place(world, Herbivore, 21, 20);
    const realRandom = Math.random;
    try {
      Math.random = () => 0.999; // every attack misses
      p.computeReward();
      expect(p._cooldownLeft).toBe(2);
      Math.random = () => 0; // would hit, but cooling down
      p.computeReward();
      expect(world.creatures.filter(c => c.type === 'herbivore' && c.alive)).toHaveLength(1);
      p.step(2.1);
      p.computeReward();
      expect(world.creatures.filter(c => c.type === 'herbivore' && c.alive)).toHaveLength(0);
    } finally {
      Math.random = realRandom;
    }
  });
});

describe('presets', () => {
  test('every preset builds a running simulation', () => {
    for (const name of Object.keys(PRESETS)) {
      const preset = getPreset(name);
      const world = new World(40, 30, 10);
      applyWorldPreset(world, preset);
      world.init();
      const sim = new Simulation(world, {
        policy: { herbivore: 'expert', predator: 'expert' },
        config: { ...preset.sim, initialHerbs: 10, initialPreds: 3 },
      });
      sim.populate();
      for (let i = 0; i < 20; i++) sim.tick(0.05);
      expect(world.foodDensity).toBe(preset.world.foodDensity);
    }
  });

  test('creature overrides apply to spawned creatures', () => {
    const world = new World(40, 30, 10);
    world.init();
    const sim = new Simulation(world, {
      policy: { herbivore: 'random', predator: 'random' },
      config: { ...getPreset('pursuit').sim, initialHerbs: 2, initialPreds: 2 },
    });
    sim.populate();
    const pred = world.creatures.find(c => c.type === 'predator');
    expect(pred.moveDuration).toBe(0.5);
    expect(pred.attackCooldown).toBe(1.5);
  });

  test('unknown presets are rejected', () => {
    expect(() => getPreset('nope')).toThrow(/Unknown preset/);
  });
});

describe('Brain weight export/import', () => {
  beforeAll(() => tf.ready());

  test('round-trips to identical predictions', () => {
    const a = new Brain(13, 8, 5);
    const b = new Brain(13, 8, 5);
    b.importWeights(JSON.parse(JSON.stringify(a.exportWeights())));
    const x = tf.randomUniform([2, 13, 13, 5]);
    const ya = a.predict(x), yb = b.predict(x);
    expect(Array.from(yb.dataSync())).toEqual(Array.from(ya.dataSync()));
    [x, ya, yb].forEach(t => t.dispose());
    a.dispose(); b.dispose();
  });

  test('rejects weights for a different network shape', () => {
    const a = new Brain(13, 8, 5);
    const b = new Brain(7, 8, 5);
    expect(() => b.importWeights(a.exportWeights())).toThrow(/do not match/);
    a.dispose(); b.dispose();
  });
});
