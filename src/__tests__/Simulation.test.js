import { describe, test, expect, beforeAll } from 'vitest';
import * as tf from '@tensorflow/tfjs';
import { World } from '../world/World.js';
import { Simulation } from '../sim/Simulation.js';
import { Metrics } from '../sim/Metrics.js';
import { DQNAgent } from '../ai/DQNAgent.js';
import { actionToward, DIR_OFFSETS } from '../creatures/Creature.js';

function makeSim(policy) {
  const world = new World(60, 40, 10);
  world.init();
  const sim = new Simulation(world, { policy, config: { initialHerbs: 20, initialPreds: 4 } });
  sim.populate();
  return sim;
}

describe('actionToward', () => {
  test('maps every direction back to its action index', () => {
    DIR_OFFSETS.forEach(([dx, dy], i) => expect(actionToward(dx * 3, dy * 2)).toBe(i));
  });
  test('returns -1 for no movement', () => {
    expect(actionToward(0, 0)).toBe(-1);
  });
});

describe('Simulation with baseline policies', () => {
  beforeAll(() => tf.ready());

  test('baseline creatures have no learning agent', () => {
    const sim = makeSim({ herbivore: 'heuristic', predator: 'random' });
    expect(sim.world.creatures.every(c => c.agent === null)).toBe(true);
  });

  test('rejects unknown policies', () => {
    expect(() => makeSim({ herbivore: 'greedy' })).toThrow(/Unknown policy/);
  });

  test('heuristic herbivores eat far more often than random ones', () => {
    const run = (policy) => {
      const sim = makeSim({ herbivore: policy, predator: 'random' });
      for (let t = 0; t < 60 / 0.05; t++) sim.tick(0.05);
      return sim.metrics.summary().herb.eatsPerMin;
    };
    expect(run('heuristic')).toBeGreaterThan(2 * run('random'));
  });

  test('respawns when a population drops below its minimum', () => {
    const sim = makeSim({ herbivore: 'random', predator: 'random' });
    sim.world.creatures.filter(c => c.type === 'herbivore').forEach(c => c.die('starved'));
    sim.tick(0.05);
    const herbs = sim.world.creatures.filter(c => c.type === 'herbivore');
    expect(herbs.length).toBe(sim.config.respawnHerbs);
  });

  test('deaths are reported to metrics with their cause', () => {
    const sim = makeSim({ herbivore: 'random', predator: 'random' });
    sim.world.creatures.find(c => c.type === 'herbivore').die('starved');
    expect(sim.metrics.herb.deathsByCause.starved).toBe(1);
  });
});

describe('Metrics', () => {
  test('rates are per creature-minute alive', () => {
    const m = new Metrics();
    const herb = { type: 'herbivore', alive: true, energy: 50, maxEnergy: 100, age: 10 };
    for (let i = 0; i < 60; i++) m.accumulate([herb, { ...herb }], 1); // 2 herbivores × 60 s
    for (let i = 0; i < 6; i++) m.onEvent('eat', herb);
    const s = m.summary().herb;
    expect(s.population).toBeCloseTo(2);
    expect(s.eatsPerMin).toBeCloseTo(3); // 6 eats over 2 creature-minutes
    expect(s.meanEnergy).toBeCloseTo(0.5);
  });
});

describe('DQNAgent.selectActions', () => {
  beforeAll(() => tf.ready());

  test('greedy batch matches single-state greedy actions', () => {
    const agent = new DQNAgent({ gridSize: 3, numChannels: 2, numActions: 4 });
    agent.epsilon = 0;
    const states = Array.from({ length: 5 }, () =>
      Float32Array.from({ length: agent.stateSize }, () => Math.random()));
    const batch = agent.selectActions(states);
    expect(batch).toEqual(states.map(s => agent.getGreedyAction(s)));
  });
});
