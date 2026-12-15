import { describe, test, expect, beforeAll } from 'vitest';
import * as tf from '@tensorflow/tfjs';
import { World } from '../world/World.js';
import { Creature } from '../creatures/Creature.js';
import { Herbivore, HERB_REWARDS } from '../creatures/Herbivore.js';
import { Predator, PRED_REWARDS } from '../creatures/Predator.js';

// Records transitions instead of learning from them.
function fakeAgent({ action = 4 } = {}) {
  return {
    gamma: 0.95,
    discountFor() { return 0.95; },
    numActions: 8,
    transitions: [],
    selectAction() { return action; },
    remember(state, a, reward, nextState, done) {
      this.transitions.push({ state, action: a, reward, nextState, done });
    },
  };
}

// A small all-grass world with no food and no creatures.
function makeWorld() {
  const w = new World(30, 30, 10);
  for (let tx = 0; tx < 30; tx++) {
    w.tiles[tx] = [];
    for (let ty = 0; ty < 30; ty++) w.tiles[tx][ty] = { type: 0, food: 0, foodTimer: 0 };
  }
  return w;
}

const at = (Cls, world, tx, ty) => new Cls((tx + 0.5) * 10, (ty + 0.5) * 10, world);
const arrive = (c) => { c.step(c.moveDuration + 0.01); };

describe('Creature death records a terminal transition', () => {
  beforeAll(() => tf.ready());

  test('starvation ends the episode with done=true and the death penalty', () => {
    const world = makeWorld();
    const c = at(Creature, world, 10, 10);
    c.agent = fakeAgent();
    world.addCreature(c);

    c.think();             // first decision: nothing to remember yet
    expect(c.agent.transitions.length).toBe(0);

    c.energy = 0.001;
    c.step(0.1);           // energy runs out mid-move

    expect(c.alive).toBe(false);
    expect(c.deathCause).toBe('starved');
    const last = c.agent.transitions.at(-1);
    expect(last.done).toBe(true);
    expect(last.nextState).toBeNull();
    expect(last.reward).toBeCloseTo(c.deathPenalty);
  });

  test('dying twice records only one terminal transition', () => {
    const world = makeWorld();
    const c = at(Creature, world, 10, 10);
    c.agent = fakeAgent();
    c.think();
    c.die('starved');
    c.die('starved');
    expect(c.agent.transitions.filter(t => t.done).length).toBe(1);
  });

  test('a creature that never decided records nothing on death', () => {
    const c = at(Creature, makeWorld(), 10, 10);
    c.agent = fakeAgent();
    c.die('starved');
    expect(c.agent.transitions.length).toBe(0);
  });
});

describe('Creature.think ordering', () => {
  beforeAll(() => tf.ready());

  test('food is eaten before the next observation, so s\' shows it gone', () => {
    const world = makeWorld();
    const h = at(Herbivore, world, 10, 10);
    h.agent = fakeAgent({ action: 4 }); // S
    h.energy = 50;
    world.addCreature(h);
    world.addFood(10, 11); // one tile south

    h.think();   // decide to move S
    arrive(h);   // now on (10, 11)
    h.think();   // eat, then observe

    const t = h.agent.transitions[0];
    // eat reward, minus the shaping potential given back now the food is gone:
    // γ·Φ(s') − Φ(s) = 0 − shapingK·(9 − 1). (The approach steps collected that
    // potential, so this can be negative: potential-based shaping telescopes.)
    const eat = HERB_REWARDS.eat * (2 - (h.energy - 30) / h.maxEnergy);
    expect(t.reward).toBeCloseTo(eat - HERB_REWARDS.shapingK * (HERB_REWARDS.shapingReach - 1), 2);
    const centre = (6 * 13 + 6) * 5; // centre cell of the 13×13×5 view
    expect(t.nextState[centre + 1]).toBe(0); // food channel empty under the creature
    expect(world.getTile(10, 11).food).toBe(0);
  });
});

describe('Predator rewards', () => {
  beforeAll(() => tf.ready());

  test('a kill records a terminal transition for the prey', () => {
    const world = makeWorld();
    const p = at(Predator, world, 10, 10);
    const h = at(Herbivore, world, 11, 10);
    p.agent = fakeAgent();
    h.agent = fakeAgent();
    p.energy = 50; // hungry
    world.addCreature(p);
    world.addCreature(h);
    h.think();

    let reward = 0;
    for (let i = 0; i < 50 && h.alive; i++) reward = p.computeReward(); // attack is probabilistic
    expect(h.alive).toBe(false);
    expect(h.deathCause).toBe('eaten');
    expect(reward).toBeGreaterThanOrEqual(PRED_REWARDS.kill);
    expect(h.agent.transitions.at(-1).done).toBe(true);
  });

  test('being near prey without attacking earns no per-step reward', () => {
    const world = makeWorld();
    const p = at(Predator, world, 10, 10);
    const h = at(Herbivore, world, 14, 10); // visible, out of attack range
    p.energy = 50;
    world.addCreature(p);
    world.addCreature(h);
    expect(p.computeReward()).toBe(0);
  });

  test('potential rises as the predator closes on visible prey', () => {
    const world = makeWorld();
    const p = at(Predator, world, 10, 10);
    world.addCreature(at(Herbivore, world, 15, 10));
    p.energy = 50;
    const far = p.potential();
    p.tileX = 13;
    expect(p.potential()).toBeGreaterThan(far);
  });
});
