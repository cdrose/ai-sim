import { describe, test, expect, afterEach } from 'vitest';
import { World, TileType } from '../world/World.js';
import { Herbivore } from '../creatures/Herbivore.js';
import { turnSteps } from '../creatures/Creature.js';

// Direction indices: 0 N, 1 NE, 2 E, 3 SE, 4 S, 5 SW, 6 W, 7 NW.
const N = 0, NE = 1, E = 2, S = 4, W = 6;

function emptyWorld(w = 20, h = 20) {
  const world = new World(w, h, 10);
  world.init();
  for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) {
    world.tiles[x][y] = { type: TileType.GRASS, food: 0, foodTimer: 0 };
  }
  world.foodSources.clear();
  return world;
}

function herbAt(world, tx, ty, props = {}) {
  const h = new Herbivore((tx + 0.5) * 10, (ty + 0.5) * 10, world);
  h.agent = null;
  Object.assign(h, props);
  world.addCreature(h);
  return h;
}

// Apply an action and run the move to completion; returns the time it took.
function move(h, action) {
  h.applyAction(action);
  let t = 0;
  while (h.isMoving) { h.step(0.01); t += 0.01; }
  return t;
}

describe('turnSteps', () => {
  test('counts 45° steps the short way round', () => {
    expect(turnSteps(N, N)).toBe(0);
    expect(turnSteps(N, NE)).toBe(1);
    expect(turnSteps(N, E)).toBe(2);
    expect(turnSteps(N, S)).toBe(4);
    expect(turnSteps(NE, W)).toBe(3);
    expect(turnSteps(7, 0)).toBe(1);
  });
});

describe('turning costs time', () => {
  test('off by default: every move takes moveDuration', () => {
    const h = herbAt(emptyWorld(), 10, 10);
    move(h, E);
    h.applyAction(W);
    expect(h._stepDuration).toBe(h.moveDuration);
  });

  test('straight on is free; each 45° of turn adds turnTime', () => {
    const h = herbAt(emptyWorld(), 10, 10, { turnTime: 0.1 });
    move(h, E);                       // first move: no previous heading
    h.applyAction(E);
    expect(h._stepDuration).toBeCloseTo(h.moveDuration);
    while (h.isMoving) h.step(0.01);
    h.applyAction(N);                 // 90° turn
    expect(h._stepDuration).toBeCloseTo(h.moveDuration + 0.2);
    while (h.isMoving) h.step(0.01);
    h.applyAction(S);                 // reversal
    expect(h._stepDuration).toBeCloseTo(h.moveDuration + 0.4);
  });

  test('a turning move really takes longer', () => {
    const h = herbAt(emptyWorld(), 10, 10, { turnTime: 0.1 });
    move(h, E);
    const straight = move(h, E);
    const reverse = move(h, W);
    expect(reverse - straight).toBeCloseTo(0.4, 1);
  });

  test('a move into the edge keeps the heading and costs no turn', () => {
    const h = herbAt(emptyWorld(), 0, 5, { turnTime: 0.1 });
    move(h, N);
    h.applyAction(W);                 // off the grid
    expect(h._stepDuration).toBe(h.moveDuration);
    expect(h._moveDir).toBe(N);
  });
});

describe('heading observation', () => {
  afterEach(() => { Herbivore.observeHeading = false; });

  test('off by default: 5 channels', () => {
    const h = herbAt(emptyWorld(), 10, 10);
    expect(h.getState().length).toBe(13 * 13 * 5);
  });

  test('marks the tile straight ahead in a sixth channel', () => {
    Herbivore.observeHeading = true;
    const h = herbAt(emptyWorld(), 10, 10);
    const ch5 = (s) => Array.from({ length: 13 * 13 }, (_, i) => s[i * 6 + 5]);
    expect(ch5(h.getState()).every(v => v === 0)).toBe(true); // no move yet
    move(h, NE);
    const s = h.getState();
    expect(s.length).toBe(13 * 13 * 6);
    const marked = ch5(s).flatMap((v, i) => (v ? [[i % 13 - 6, Math.floor(i / 13) - 6]] : []));
    expect(marked).toEqual([[1, -1]]);
  });
});
