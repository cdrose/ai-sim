import { describe, test, expect } from 'vitest';
import { ReplayBuffer } from '../ai/ReplayBuffer.js';

const entry = (id, reward = 0) => ({
  id,
  state: new Float32Array([id]),
  action: 0,
  reward,
  nextState: new Float32Array([id + 1]),
  done: false,
});

describe('ReplayBuffer', () => {
  test('starts empty', () => {
    expect(new ReplayBuffer(10).size).toBe(0);
  });

  test('push increases size', () => {
    const buf = new ReplayBuffer(10);
    buf.push(entry(0));
    buf.push(entry(1));
    expect(buf.size).toBe(2);
  });

  test('size is capped at maxSize after overflow', () => {
    const buf = new ReplayBuffer(3);
    for (let i = 0; i < 10; i++) buf.push(entry(i));
    expect(buf.size).toBe(3);
  });

  test('overflow replaces the oldest entries first', () => {
    const buf = new ReplayBuffer(3);
    for (let i = 0; i < 5; i++) buf.push(entry(i));
    expect(buf.buffer.map(e => e.id).sort()).toEqual([2, 3, 4]);
  });

  test('sample returns exactly the requested count', () => {
    const buf = new ReplayBuffer(20);
    for (let i = 0; i < 20; i++) buf.push(entry(i));
    expect(buf.sample(8).length).toBe(8);
  });

  test('sample returns no duplicate entries', () => {
    const buf = new ReplayBuffer(10);
    for (let i = 0; i < 10; i++) buf.push(entry(i));
    const ids = buf.sample(10).map(e => e.id);
    expect(new Set(ids).size).toBe(10);
  });

  test('sample when buffer is smaller than requested count returns all entries', () => {
    const buf = new ReplayBuffer(10);
    buf.push(entry(0));
    buf.push(entry(1));
    expect(buf.sample(8).length).toBe(2);
  });

  test('setMaxSize keeps the most recent entries, even after the buffer has wrapped', () => {
    const buf = new ReplayBuffer(5);
    for (let i = 0; i < 7; i++) buf.push(entry(i)); // wrapped: slots hold 5,6,2,3,4
    buf.setMaxSize(3);
    expect(buf.size).toBe(3);
    expect(buf.buffer.map(e => e.id)).toEqual([4, 5, 6]);
    buf.push(entry(7)); // continues evicting the oldest
    expect(buf.buffer.map(e => e.id).sort()).toEqual([5, 6, 7]);
  });

  test('setMaxSize to a larger value keeps existing entries', () => {
    const buf = new ReplayBuffer(5);
    for (let i = 0; i < 5; i++) buf.push(entry(i));
    buf.setMaxSize(20);
    expect(buf.size).toBe(5);
    buf.push(entry(5));
    expect(buf.size).toBe(6);
  });
});

describe('ReplayBuffer — priority sampling', () => {
  test('prioritySize starts at 0', () => {
    expect(new ReplayBuffer(20).prioritySize).toBe(0);
  });

  test('small per-step rewards do not enter the priority pool', () => {
    const buf = new ReplayBuffer(20);
    for (let i = 0; i < 10; i++) buf.push(entry(i, 0.1));
    expect(buf.prioritySize).toBe(0);
  });

  test('rare-event rewards (positive and negative) enter the priority pool', () => {
    const buf = new ReplayBuffer(20);
    buf.push(entry(1, 1.0));
    buf.push(entry(2, -1.0));
    expect(buf.prioritySize).toBe(2);
  });

  test('priority pool is capped at priorityMax', () => {
    const buf = new ReplayBuffer(100); // _priorityMax = max(50, floor(100*0.1)) = 50
    for (let i = 0; i < 200; i++) buf.push(entry(i, 1.0));
    expect(buf.prioritySize).toBe(buf._priorityMax);
  });

  test('sample includes priority entries when available', () => {
    const buf = new ReplayBuffer(100);
    for (let i = 0; i < 80; i++) buf.push(entry(i));
    for (let i = 0; i < 4; i++) buf.push(entry(1000 + i, 1.0));
    const batch = buf.sample(8, 0.5);
    expect(batch.filter(e => e.reward === 1.0).length).toBeGreaterThan(0);
  });

  // Regression: the priority pool used to hold references to experiences whose
  // tensors the main buffer had already disposed, crashing training when
  // rare events were older than the main buffer's window.
  test('priority entries older than the main buffer remain valid', () => {
    const buf = new ReplayBuffer(100); // priority pool 50
    for (let i = 0; i < 5000; i++) buf.push(entry(i, i % 50 === 0 ? 1.0 : 0));
    const batch = buf.sample(32, 0.5);
    expect(batch.length).toBe(32);
    for (const e of batch) {
      expect(e.state).toBeInstanceOf(Float32Array);
      expect(e.state[0]).toBe(e.id);
    }
  });
});
