import * as tf from '@tensorflow/tfjs';
import { World } from './world/World.js';
import { Renderer } from './world/Renderer.js';
import { Herbivore } from './creatures/Herbivore.js';
import { Predator } from './creatures/Predator.js';
import { Toolbar } from './ui/Toolbar.js';
import { HUD } from './ui/HUD.js';
import { Controls } from './ui/Controls.js';
import { LossChart } from './ui/LossChart.js';
import { ModelInspector } from './ui/ModelInspector.js';
import { DebugConsole } from './ui/DebugConsole.js';
import { Simulation } from './sim/Simulation.js';

const canvas = document.getElementById('sim-canvas');

function resizeCanvas() {
  const sidebar = document.getElementById('sidebar');
  canvas.width = window.innerWidth - sidebar.offsetWidth - 4;
  canvas.height = window.innerHeight;
}
window.addEventListener('resize', resizeCanvas);
resizeCanvas();

const TILE_SIZE = 10;
const gridW = Math.floor(canvas.width / TILE_SIZE);
const gridH = Math.floor(canvas.height / TILE_SIZE);

const world = new World(gridW, gridH, TILE_SIZE);
world.init();

const renderer = new Renderer(canvas, world);
const toolbar = new Toolbar(canvas, world);
const hud = new HUD(document.getElementById('hud'));
const controls = new Controls(document.getElementById('controls'), world);
const herbChart = new LossChart(document.getElementById('chart-herb'), '🌿 Herb Loss', '#4caf50');
const predChart = new LossChart(document.getElementById('chart-pred'), '🦊 Pred Loss', '#ff7043');
// Behaviour charts: rates per living creature-minute, one point per window.
// Dashed lines mark roughly what each species needs to break even on energy.
const herbEatsChart = new LossChart(document.getElementById('chart-herb-eats'),
  '🌿 Herb eats / min', '#4caf50', { digits: 1, minY: 0, refLine: { value: 6, label: 'survival' } });
const predKillsChart = new LossChart(document.getElementById('chart-pred-kills'),
  '🦊 Pred kills / min', '#ff7043', { digits: 1, minY: 0, refLine: { value: 1.1, label: 'survival' } });
const behaviourStats = document.getElementById('behaviour-stats');
const METRICS_WINDOW_SEC = 30;
const fmtLife = (s) => (s == null ? '—' : `${s.toFixed(0)}s`);
function renderBehaviourStats(sum, simTimeTotal) {
  behaviourStats.innerHTML = `
    <div class="stat">Sim time: <strong>${(simTimeTotal / 60).toFixed(1)} min</strong></div>
    <div class="stat">🌿 eats/min <strong>${sum.herb.eatsPerMin.toFixed(1)}</strong>
      · starved <strong>${sum.herb.starvedPerMin.toFixed(2)}</strong>
      · eaten <strong>${sum.herb.eatenPerMin.toFixed(2)}</strong></div>
    <div class="stat">🌿 lifespan <strong>${fmtLife(sum.herb.meanLifespan)}</strong>
      · energy <strong>${(sum.herb.meanEnergy * 100).toFixed(0)}%</strong></div>
    <div class="stat">🦊 kills/min <strong>${sum.pred.killsPerMin.toFixed(2)}</strong>
      · lifespan <strong>${fmtLife(sum.pred.meanLifespan)}</strong></div>`;
}
let simTimeTotal = 0;

const inspector = new ModelInspector(Herbivore.agent, Predator.agent);
document.getElementById('btn-inspect').addEventListener('click', () => inspector.open());

const debugConsole = new DebugConsole(document.getElementById('debug-console'));

// Log every Nth training step to avoid flooding; every step when paused.
const LOG_INTERVAL = 20;
const makeTrainLogger = (label) => (s) => {
  if (!simPaused && s.stepCount % LOG_INTERVAL !== 0) return;
  const ac = s.actionCounts.map((n, i) => `${i}:${n}`).join(' ');
  DebugConsole.log('TRAIN',
    `${label} step:${s.stepCount} loss:${s.loss.toFixed(4)} ε:${s.epsilon.toFixed(3)}\n` +
    `  buf:${s.bufferSize}/${s.bufferMax} (priority pool:${s.prioritySize})\n` +
    `  batch(${s.batchSize}) priority:${s.nPriority} terminal:${s.nTerminal}\n` +
    `  reward μ=${s.rewardMean.toFixed(3)} σ=${s.rewardStd.toFixed(3)} ` +
    `[${s.rewardMin.toFixed(2)}, ${s.rewardMax.toFixed(2)}]\n` +
    `  Q-spread:${s.qSpreadMean.toFixed(4)}  food-visible:${(s.foodVisibleFrac*100).toFixed(0)}%\n` +
    `  actions: ${ac}`
  );
};
Herbivore.agent.onTrainStep = makeTrainLogger('HERB');
Predator.agent.onTrainStep  = makeTrainLogger('PRED');

let simPaused   = false;
let stepOnce    = false;

debugConsole.onPauseToggle = (isPaused) => {
  simPaused = isPaused;
};
debugConsole.onStep = () => {
  stepOnce = true;
};

const sim = new Simulation(world);
sim.populate();

controls.wireAgents(Herbivore.agent, Predator.agent);

let lastTime = performance.now();
let simSpeed = 1;
const chartedSteps = { herb: 0, pred: 0 };

controls.onSpeedChange = (s) => { simSpeed = s; };

async function loop(now) {
  const rawDt = (now - lastTime) / 1000;
  lastTime = now;

  const shouldTick = !simPaused || stepOnce;
  if (stepOnce) stepOnce = false;

  if (shouldTick) {
    const dt = Math.min(rawDt * simSpeed, 0.1);

    sim.tick(dt);
    simTimeTotal += dt;
    if (sim.metrics.time >= METRICS_WINDOW_SEC) {
      const sum = sim.metrics.summary();
      herbEatsChart.addLoss(sum.herb.eatsPerMin);
      predKillsChart.addLoss(sum.pred.killsPerMin);
      renderBehaviourStats(sum, simTimeTotal);
      sim.metrics.reset();
    }

    // Fire-and-forget training; surface failures instead of dropping them
    for (const [label, agent] of [['HERB', Herbivore.agent], ['PRED', Predator.agent]]) {
      agent.trainStep().catch(err => {
        console.error(`${label} trainStep failed`, err);
        DebugConsole.log('WARN', `${label} trainStep failed: ${err.message}`);
      });
    }

    // Feed loss values into charts — once per completed training step, not per frame
    if (Herbivore.agent.stepCount > chartedSteps.herb) {
      chartedSteps.herb = Herbivore.agent.stepCount;
      herbChart.addLoss(Herbivore.agent.lastLoss);
    }
    if (Predator.agent.stepCount > chartedSteps.pred) {
      chartedSteps.pred = Predator.agent.stepCount;
      predChart.addLoss(Predator.agent.lastLoss);
    }
  }

  renderer.render(toolbar.activeTool);
  hud.update(world, Herbivore.agent, Predator.agent);
  herbChart.render();
  predChart.render();
  herbEatsChart.render();
  predKillsChart.render();

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);
