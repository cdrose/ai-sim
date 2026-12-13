#!/usr/bin/env node
// Runs scripts/train.mjs over a matrix of policies × presets × seeds in
// parallel, then prints one table of the summaries (mean ± spread over seeds).
//
//   node scripts/bench.mjs --herb random,heuristic,expert --pred expert \
//        --preset default,scarce --seeds 1,2,3 --minutes 20
//
// Options: --herb, --pred, --preset, --seeds (comma lists), --minutes,
// --eval-minutes, --jobs (parallel runs, default 6), --backend (default cpu,
// fine for baselines; use node for dqn), --tag (prefix for run names).
// Any other train.mjs option can be passed after `--`.

import { parseArgs } from 'node:util';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { values: opt, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    herb: { type: 'string', default: 'expert' },
    pred: { type: 'string', default: 'expert' },
    preset: { type: 'string', default: 'default' },
    seeds: { type: 'string', default: '1,2,3' },
    minutes: { type: 'string', default: '20' },
    'eval-minutes': { type: 'string', default: '0' },
    jobs: { type: 'string', default: '6' },
    backend: { type: 'string', default: 'cpu' },
    tag: { type: 'string', default: 'bench' },
  },
});
const list = (s) => s.split(',').map(x => x.trim()).filter(Boolean);
const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const runs = [];
for (const preset of list(opt.preset))
  for (const herb of list(opt.herb))
    for (const pred of list(opt.pred))
      for (const seed of list(opt.seeds))
        runs.push({ preset, herb, pred, seed, name: `${opt.tag}-${preset}-${herb}-${pred}-s${seed}` });

console.log(`${runs.length} runs, ${opt.jobs} at a time…`);
const t0 = Date.now();

function runOne(r) {
  return new Promise((resolve) => {
    const args = [join(root, 'scripts', 'train.mjs'),
      '--preset', r.preset, '--herb', r.herb, '--pred', r.pred, '--seed', r.seed,
      '--minutes', opt.minutes, '--eval-minutes', opt['eval-minutes'],
      '--backend', opt.backend, '--name', r.name, ...positionals];
    const child = spawn(process.execPath, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', d => { err += d; });
    child.on('close', (code) => {
      if (code !== 0) {
        console.error(`✗ ${r.name} exited ${code}\n${err.split('\n').slice(-5).join('\n')}`);
        return resolve(null);
      }
      const s = JSON.parse(readFileSync(join(root, 'runs', `${r.name}.summary.json`), 'utf8'));
      console.log(`✓ ${r.name} (${s.wallSeconds.toFixed(0)}s)`);
      resolve({ ...r, s });
    });
  });
}

const results = [];
let next = 0;
await Promise.all(Array.from({ length: Number(opt.jobs) }, async () => {
  while (next < runs.length) results.push(await runOne(runs[next++]));
}));

// Group over seeds.
const groups = new Map();
for (const r of results.filter(Boolean)) {
  const key = `${r.preset}|${r.herb}|${r.pred}`;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push(r.s);
}
const stat = (arr, k) => {
  const v = arr.map(s => s[k]).filter(x => x !== null && x !== undefined);
  if (!v.length) return '—';
  const m = v.reduce((a, b) => a + b, 0) / v.length;
  const spread = (Math.max(...v) - Math.min(...v)) / 2;
  const d = Math.abs(m) >= 10 ? 0 : 2;
  return `${m.toFixed(d)}±${spread.toFixed(d)}`;
};
const cols = [
  ['herbEatsPerMin', 'h eat/m'], ['herbStarvedPerMin', 'h starve/m'], ['herbEatenPerMin', 'h eaten/m'],
  ['herbDeathsPerMin', 'h death/m'], ['herbLifespan', 'h life s'], ['herbEnergy', 'h energy'],
  ['herbPopulation', 'h pop'], ['predKillsPerMin', 'p kill/m'], ['predStarvedPerMin', 'p starve/m'],
  ['predEnergy', 'p energy'], ['predPopulation', 'p pop'],
];
const W = 12;
console.log(`\n${'preset'.padEnd(10)} ${'herb'.padEnd(9)} ${'pred'.padEnd(9)} ` +
  cols.map(([, h]) => h.padStart(W)).join(''));
for (const [key, arr] of groups) {
  const [preset, herb, pred] = key.split('|');
  console.log(`${preset.padEnd(10)} ${herb.padEnd(9)} ${pred.padEnd(9)} ` +
    cols.map(([k]) => stat(arr, k).padStart(W)).join(''));
}
console.log(`\n(${((Date.now() - t0) / 1000).toFixed(0)}s; mean±half-range over ${list(opt.seeds).length} seeds)`);
