#!/usr/bin/env node
// Headless training / evaluation runner. Runs the same Simulation as the
// browser app, with no rendering and a fixed timestep, and reports behavioural
// metrics (how often creatures eat / kill / die) per window of simulated time.
//
//   npm run train -- --minutes 30
//   npm run train -- --herb heuristic --pred heuristic --minutes 10   # reference baseline
//   npm run train -- --herb random --pred random --minutes 10         # floor baseline
//
// Options (sim time is in simulated seconds/minutes, not wall-clock):
//   --herb, --pred      dqn | random | heuristic | expert  (default dqn)
//   --preset NAME       environment preset, see src/sim/presets.js (default 'default')
//   --minutes N         simulated minutes to train/run     (default 30)
//   --eval-minutes N    then freeze the DQN agents (no training, ε = --eval-eps)
//                       and measure for N more minutes      (default 0)
//   --eval-eps F        exploration during evaluation      (default 0)
//   --herb-params JSON  override Herbivore.expertParams, e.g. '{"threatWeight":2}'
//   --pred-params JSON  override Predator.expertParams
//   --herb-rewards JSON override HERB_REWARDS, e.g. '{"flock":0,"crowd":0}'
//   --pred-rewards JSON override PRED_REWARDS
//   --herb-set JSON     set herbivore properties at spawn, e.g. '{"turnTime":0.1}'
//   --pred-set JSON     set predator properties at spawn
//   --heading           both species observe their heading (a 6th input channel)
//   --probe             record herbivore decision stats (see scripts/probe.mjs)
//   --save              save trained weights to runs/models/NAME.<herb|pred>.json
//   --load-herb FILE    start the herbivore network from saved weights
//   --load-pred FILE    start the predator network from saved weights
//   --window S          metrics window, simulated seconds  (default 60)
//   --dt S              simulation timestep                (default 0.05)
//   --train-every N     train one batch per N transitions  (default 4)
//   --eps-decay F       per-batch ε decay                  (agent default 0.9995)
//   --eps-min F         ε floor                            (agent default 0.1)
//   --gamma-sec F       discount per simulated second      (agent default 0.975);
//                       0 = classic fixed discount per decision (0.95)
//   --grid WxH          world size in tiles                (default 120x80)
//   --seed N            seed Math.random for repeatable worlds
//   --backend B         node | cpu                         (default node; cpu is very slow)
//   --name NAME         results go to runs/NAME.jsonl      (default: from the options)

import { parseArgs } from 'node:util';
import {
  mkdirSync, writeFileSync, appendFileSync, existsSync, readdirSync, linkSync, copyFileSync,
  readFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const { values: opt } = parseArgs({
  options: {
    herb: { type: 'string', default: 'dqn' },
    pred: { type: 'string', default: 'dqn' },
    minutes: { type: 'string', default: '30' },
    preset: { type: 'string', default: 'default' },
    'eval-minutes': { type: 'string', default: '0' },
    'eval-eps': { type: 'string', default: '0' },
    'herb-params': { type: 'string' },
    'pred-params': { type: 'string' },
    'herb-rewards': { type: 'string' },
    'pred-rewards': { type: 'string' },
    'herb-set': { type: 'string' },
    'pred-set': { type: 'string' },
    heading: { type: 'boolean', default: false },
    save: { type: 'boolean', default: false },
    probe: { type: 'boolean', default: false },
    'load-herb': { type: 'string' },
    'load-pred': { type: 'string' },
    window: { type: 'string', default: '60' },
    dt: { type: 'string', default: '0.05' },
    'train-every': { type: 'string', default: '4' },
    'eps-decay': { type: 'string' },
    'eps-min': { type: 'string' },
    'gamma-sec': { type: 'string' },
    grid: { type: 'string', default: '120x80' },
    seed: { type: 'string' },
    backend: { type: 'string', default: 'node' },
    name: { type: 'string' },
  },
});

const trainSec = Number(opt.minutes) * 60;
const evalSec = Number(opt['eval-minutes']) * 60;
const totalSec = trainSec + evalSec;
const windowSec = Number(opt.window);
const dt = Number(opt.dt);
const trainEvery = Number(opt['train-every']);
const [gridW, gridH] = opt.grid.split('x').map(Number);
const usesDqn = opt.herb === 'dqn' || opt.pred === 'dqn';

// Seed before any module creates models or worlds.
if (opt.seed !== undefined) {
  let a = Number(opt.seed) >>> 0;
  Math.random = () => { // mulberry32
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Workaround for a tfjs-node 4.x install bug on Windows with newer Node versions:
// the install script puts tensorflow.dll in lib/napi-v<current N-API version>,
// but the prebuilt binding lives in lib/napi-v8 and needs the DLL beside it.
function fixTfjsNodeDll() {
  if (process.platform !== 'win32') return;
  let lib;
  try {
    lib = join(dirname(createRequire(import.meta.url).resolve('@tensorflow/tfjs-node/package.json')), 'lib');
  } catch { return; } // not installed
  if (!existsSync(lib)) return;
  const dirs = readdirSync(lib).filter(d => d.startsWith('napi-v'));
  const bindingDir = dirs.find(d => existsSync(join(lib, d, 'tfjs_binding.node')));
  const dllDir = dirs.find(d => existsSync(join(lib, d, 'tensorflow.dll')));
  if (!bindingDir || !dllDir || existsSync(join(lib, bindingDir, 'tensorflow.dll'))) return;
  const src = join(lib, dllDir, 'tensorflow.dll');
  const dst = join(lib, bindingDir, 'tensorflow.dll');
  try { linkSync(src, dst); } catch { copyFileSync(src, dst); }
  console.log(`(fixed tfjs-node install: linked tensorflow.dll into lib/${bindingDir})`);
}

// Pick the TF.js backend before importing anything that builds a model.
const tf = await import('@tensorflow/tfjs');
let backendNote = 'cpu';
if (opt.backend === 'node') {
  fixTfjsNodeDll();
  // tfjs-node 4.x calls util.isNullOrUndefined, which Node 23+ removed.
  const nodeUtil = createRequire(import.meta.url)('util');
  nodeUtil.isNullOrUndefined ??= (x) => x === null || x === undefined;
  try {
    await import('@tensorflow/tfjs-node');
    backendNote = 'tensorflow (native)';
  } catch (err) {
    if (usesDqn) {
      console.error(
        `Could not load @tensorflow/tfjs-node (${err.message.split('\n')[0]}).\n` +
        'Its install script has probably not run. Approve it with\n' +
        '  npm install-scripts approve @tensorflow/tfjs-node && npm rebuild @tensorflow/tfjs-node\n' +
        'or pass --backend cpu (very slow for training).');
      process.exit(1);
    }
  }
}
if (backendNote === 'cpu') await tf.setBackend('cpu');
await tf.ready();
// Silence the "install tfjs-node for speed" advisory on the cpu backend.
const _warn = console.warn;
console.warn = (...a) => { if (!String(a[0]).includes('TensorFlow.js in Node.js')) _warn(...a); };

const { World } = await import('../src/world/World.js');
const { Simulation } = await import('../src/sim/Simulation.js');
const { Herbivore, HERB_REWARDS } = await import('../src/creatures/Herbivore.js');
const { Predator, PRED_REWARDS } = await import('../src/creatures/Predator.js');
const { getPreset, applyWorldPreset } = await import('../src/sim/presets.js');

if (opt['herb-params']) Object.assign(Herbivore.expertParams, JSON.parse(opt['herb-params']));
if (opt['pred-params']) Object.assign(Predator.expertParams, JSON.parse(opt['pred-params']));
if (opt['herb-rewards']) Object.assign(HERB_REWARDS, JSON.parse(opt['herb-rewards']));
if (opt['pred-rewards']) Object.assign(PRED_REWARDS, JSON.parse(opt['pred-rewards']));
if (opt.heading) Herbivore.observeHeading = Predator.observeHeading = true; // before agents exist
const preset = getPreset(opt.preset);
const world = new World(gridW, gridH, 10);
applyWorldPreset(world, preset);
world.init();
const presetCreatures = preset.sim?.creatures ?? {};
const simConfig = {
  ...preset.sim,
  creatures: {
    ...presetCreatures,
    herbivore: { ...presetCreatures.herbivore, ...(opt['herb-set'] ? JSON.parse(opt['herb-set']) : {}) },
    predator: { ...presetCreatures.predator, ...(opt['pred-set'] ? JSON.parse(opt['pred-set']) : {}) },
  },
};
const sim = new Simulation(world, {
  policy: { herbivore: opt.herb, predator: opt.pred }, config: simConfig,
});

const agents = [];
if (opt.herb === 'dqn') agents.push(['herb', Herbivore.agent]);
if (opt.pred === 'dqn') agents.push(['pred', Predator.agent]);
const trainStats = {};
for (const [key, agent] of agents) {
  const loadPath = opt[`load-${key}`];
  if (loadPath) {
    agent.brain.importWeights(JSON.parse(readFileSync(loadPath, 'utf8')));
    console.log(`loaded ${key} weights from ${loadPath}`);
  }
  if (opt['eps-decay'] !== undefined) agent.epsilonDecay = Number(opt['eps-decay']);
  if (opt['eps-min'] !== undefined) agent.epsilonMin = Number(opt['eps-min']);
  if (opt['gamma-sec'] !== undefined) {
    agent.gammaPerSecond = Number(opt['gamma-sec']) > 0 ? Number(opt['gamma-sec']) : null;
  }
  trainStats[key] = { n: 0, loss: 0, qSpread: 0 };
  agent.onTrainStep = (s) => {
    const t = trainStats[key];
    t.n++; t.loss += s.loss; t.qSpread += s.qSpreadMean;
  };
}
const probe = opt.probe ? (await import('./probe.mjs')).attachHerbProbe(Herbivore) : null;
sim.populate();

const name = opt.name ?? `${opt.preset}-${opt.herb}-${opt.pred}-${opt.minutes}m` +
  `${evalSec ? `+${opt['eval-minutes']}e` : ''}${opt.seed !== undefined ? `-s${opt.seed}` : ''}`;
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outPath = join(root, 'runs', `${name}.jsonl`);
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, '');

console.log(`AI-Sim headless | preset ${opt.preset} | herb:${opt.herb} pred:${opt.pred} | ` +
  `${opt.minutes} sim-min${evalSec ? ` + ${opt['eval-minutes']} eval (ε=${opt['eval-eps']})` : ''}, ` +
  `window ${windowSec}s, dt ${dt}, train every ${trainEvery} | grid ${gridW}x${gridH} | ` +
  `backend ${backendNote}${opt.seed !== undefined ? ` | seed ${opt.seed}` : ''}`);
console.log(`results → ${outPath}\n`);

const f = (x, d = 2) => (x === null || x === undefined ? '—' : x.toFixed(d));
const header =
  '  min | herb pop  eat/min  starve/min  eaten/min  life(s)  energy |' +
  ' pred pop  kill/min  starve/min  life(s) |  herb ε    loss  Qspr |  pred ε    loss  Qspr | sim×';
console.log(header);
console.log('-'.repeat(header.length));

const wallStart = performance.now();
let wallWindow = wallStart;
const allWindows = [];
let phase = 'train';

function saveWeights() {
  if (!opt.save) return;
  mkdirSync(join(root, 'runs', 'models'), { recursive: true });
  for (const [key, agent] of agents) {
    const p = join(root, 'runs', 'models', `${name}.${key}.json`);
    writeFileSync(p, JSON.stringify({ ...agent.brain.exportWeights(), trainSteps: agent.stepCount }));
    console.log(`saved ${key} weights → ${p}`);
  }
}

while (sim.time < totalSec - 1e-9) {
  if (phase === 'train' && evalSec > 0 && sim.time >= trainSec - 1e-9) {
    phase = 'eval';
    saveWeights();
    for (const [, agent] of agents) {
      agent.epsilon = agent.epsilonMin = Number(opt['eval-eps']);
    }
    sim.metrics.reset();
    probe?.reset();
    console.log(`-- evaluation: training frozen, ε = ${opt['eval-eps']} --`);
  }

  sim.tick(dt);

  if (phase === 'train') for (const [, agent] of agents) {
    while (agent.transitionsSinceTrain >= trainEvery) {
      agent.transitionsSinceTrain -= trainEvery;
      await agent.trainStep();
    }
  }

  if (sim.metrics.time >= windowSec - 1e-9) {
    const m = sim.metrics.summary();
    const now = performance.now();
    const speed = m.simTime / ((now - wallWindow) / 1000);
    wallWindow = now;

    const agentCols = {};
    for (const [key, agent] of agents) {
      const t = trainStats[key];
      agentCols[key] = {
        epsilon: agent.epsilon, trainSteps: agent.stepCount, batches: t.n,
        loss: t.n ? t.loss / t.n : null, qSpread: t.n ? t.qSpread / t.n : null,
      };
      trainStats[key] = { n: 0, loss: 0, qSpread: 0 };
    }
    const row = { simMinutes: sim.time / 60, phase, ...m, agents: agentCols, simSpeed: speed };
    allWindows.push(row);
    appendFileSync(outPath, JSON.stringify(row) + '\n');

    const h = m.herb, p = m.pred, ah = agentCols.herb, ap = agentCols.pred;
    const ag = (a) => (a ? `${f(a.epsilon, 3).padStart(7)} ${f(a.loss, 4).padStart(7)} ${f(a.qSpread, 2).padStart(5)}` : '      —       —     —');
    console.log(
      `${f(row.simMinutes, 1).padStart(5)} | ${f(h.population, 1).padStart(8)} ${f(h.eatsPerMin).padStart(8)} ` +
      `${f(h.starvedPerMin, 3).padStart(11)} ${f(h.eatenPerMin, 3).padStart(10)} ${f(h.meanLifespan, 1).padStart(8)} ` +
      `${f(h.meanEnergy).padStart(7)} | ${f(p.population, 1).padStart(8)} ${f(p.killsPerMin).padStart(9)} ` +
      `${f(p.starvedPerMin, 3).padStart(11)} ${f(p.meanLifespan, 1).padStart(8)} | ${ag(ah)} | ${ag(ap)} | ${f(speed, 1).padStart(4)}`);
    sim.metrics.reset();
  }
}

// Summary: the evaluation windows if there was an evaluation phase, otherwise
// the mean of the last quarter of windows (the "converged" behaviour).
const evalWindows = allWindows.filter(r => r.phase === 'eval');
const tail = evalWindows.length ? evalWindows
  : allWindows.slice(-Math.max(1, Math.floor(allWindows.length / 4)));
const mean = (sel) => {
  const v = tail.map(sel).filter(x => x !== null && x !== undefined);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};
const summary = {
  name, preset: opt.preset, herb: opt.herb, pred: opt.pred, seed: opt.seed ?? null,
  trainMinutes: trainSec / 60, evalMinutes: evalSec / 60,
  herbRewards: opt['herb-rewards'] ? JSON.parse(opt['herb-rewards']) : undefined,
  predRewards: opt['pred-rewards'] ? JSON.parse(opt['pred-rewards']) : undefined,
  herbSet: opt['herb-set'] ? JSON.parse(opt['herb-set']) : undefined,
  predSet: opt['pred-set'] ? JSON.parse(opt['pred-set']) : undefined,
  heading: opt.heading || undefined,
  summarised: evalWindows.length ? 'eval' : 'last quarter', lastWindows: tail.length,
  herbPopulation: mean(r => r.herb.population),
  herbEnergy: mean(r => r.herb.meanEnergy),
  herbDeathsPerMin: mean(r => r.herb.deathsPerMin),
  herbEatsPerMin: mean(r => r.herb.eatsPerMin),
  herbStarvedPerMin: mean(r => r.herb.starvedPerMin),
  herbEatenPerMin: mean(r => r.herb.eatenPerMin),
  herbLifespan: mean(r => r.herb.meanLifespan),
  predPopulation: mean(r => r.pred.population),
  predKillsPerMin: mean(r => r.pred.killsPerMin),
  predEnergy: mean(r => r.pred.meanEnergy),
  predStarvedPerMin: mean(r => r.pred.starvedPerMin),
  probe: probe?.summary(),
  wallSeconds: (performance.now() - wallStart) / 1000,
};
if (phase === 'train') saveWeights();
writeFileSync(join(root, 'runs', `${name}.summary.json`), JSON.stringify(summary, null, 2));
console.log(`\n${summary.summarised} (${tail.length} window(s)): herb eat/min ${f(summary.herbEatsPerMin)}, ` +
  `starve/min ${f(summary.herbStarvedPerMin, 3)}, eaten/min ${f(summary.herbEatenPerMin, 3)}, ` +
  `life ${f(summary.herbLifespan, 1)}s | pred kill/min ${f(summary.predKillsPerMin)}, ` +
  `starve/min ${f(summary.predStarvedPerMin, 3)} | wall ${f(summary.wallSeconds, 0)}s`);
if (summary.probe) {
  console.log('herbivore probe: ' + Object.entries(summary.probe)
    .filter(([k]) => k !== 'byCase')
    .map(([k, v]) => `${k} ${k === 'decisions' ? v : f(v, 3)}`).join(', '));
}
