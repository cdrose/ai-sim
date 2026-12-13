import * as tf from '@tensorflow/tfjs';
import { Brain } from './Brain.js';
import { ReplayBuffer } from './ReplayBuffer.js';

// States are passed around as flat Float32Arrays in HWC order
// (gridSize × gridSize × numChannels). Tensors are only created inside
// selectAction / trainStep and are always disposed there.
const toArray = (s) => (s instanceof Float32Array ? s : Float32Array.from(s.dataSync()));

export class DQNAgent {
  constructor(options = {}) {
    this.gridSize = options.gridSize ?? 7;
    this.numActions = options.numActions ?? 8;
    this.numChannels = options.numChannels ?? 5;
    // Discounting is per second of simulated time by default, so the horizon is the
    // same for fast and slow creatures: 0.975/s ≈ a 40 s horizon. Each transition
    // is discounted by gammaPerSecond^(its duration). Passing only `gamma` (or
    // gammaPerSecond: null) gives the classic fixed discount per decision.
    this.gammaPerSecond = options.gammaPerSecond !== undefined ? options.gammaPerSecond
      : (options.gamma !== undefined ? null : 0.975);
    this.gamma = options.gamma ?? 0.95;
    this.epsilon = options.epsilon ?? 1.0;
    this.epsilonMin = options.epsilonMin ?? 0.1;
    this.epsilonDecay = options.epsilonDecay ?? 0.9995;
    this.batchSize = options.batchSize ?? 32;
    this.targetSyncInterval = options.targetSyncInterval ?? 500;
    this.stateSize = this.gridSize * this.gridSize * this.numChannels;
    this.brain = new Brain(this.gridSize, this.numActions, this.numChannels);
    this.buffer = new ReplayBuffer(options.bufferSize ?? 10000);
    this.stepCount = 0;
    this.lastLoss = 0;
    this.transitionsSinceTrain = 0; // lets a runner train at a fixed replay ratio
    this._training = false; // guard against concurrent async calls
    this.onTrainStep = null; // (stats) => void — wired by main.js for debug logging
  }

  _toTensor(states) {
    const data = new Float32Array(states.length * this.stateSize);
    states.forEach((s, i) => { if (s) data.set(s, i * this.stateSize); }); // null → zeros
    return tf.tensor4d(data, [states.length, this.gridSize, this.gridSize, this.numChannels]);
  }

  selectAction(state) {
    if (Math.random() < this.epsilon) {
      return Math.floor(Math.random() * this.numActions);
    }
    return this.getGreedyAction(state);
  }

  // ε-greedy actions for many states with a single forward pass.
  selectActions(states) {
    const actions = new Array(states.length);
    const greedyIdx = [];
    for (let i = 0; i < states.length; i++) {
      if (Math.random() < this.epsilon) actions[i] = Math.floor(Math.random() * this.numActions);
      else greedyIdx.push(i);
    }
    if (greedyIdx.length > 0) {
      const best = tf.tidy(() => this.brain.predict(
        this._toTensor(greedyIdx.map(i => toArray(states[i])))).argMax(1).dataSync());
      greedyIdx.forEach((i, k) => { actions[i] = best[k]; });
    }
    return actions;
  }

  getGreedyAction(state) {
    return tf.tidy(() => {
      const qValues = this.brain.predict(this._toTensor([toArray(state)]));
      return qValues.argMax(1).dataSync()[0];
    });
  }

  // Discount for a transition lasting `seconds` of simulated time.
  discountFor(seconds) {
    return this.gammaPerSecond != null && seconds != null
      ? this.gammaPerSecond ** seconds
      : this.gamma;
  }

  // `nextState` may be null when `done` is true (it is never evaluated).
  // `discount` is the factor applied to the next state's value (see discountFor).
  // Rewards are stored unclipped: each creature's reward scale is designed so
  // returns stay small, and the Huber loss bounds the gradient of large errors.
  remember(state, action, reward, nextState, done, discount = this.gamma) {
    this.buffer.push({
      state: toArray(state),
      action,
      reward,
      nextState: nextState ? toArray(nextState) : null,
      done,
      discount,
    });
    this.transitionsSinceTrain++;
  }

  async trainStep() {
    // Skip if a training step is already in progress — prevents concurrent
    // model.fit() calls that cause diverging Q-value targets.
    if (this._training) return;
    if (this.buffer.size < this.batchSize) return;

    this._training = true;
    let states, nextStates, targets;
    try {
      const batch = this.buffer.sample(this.batchSize);

      states = this._toTensor(batch.map(e => e.state));
      nextStates = this._toTensor(batch.map(e => e.nextState));

      const currentQsData = tf.tidy(() => this.brain.predict(states).arraySync());
      // Double DQN: online network selects the best next action, target network
      // evaluates it.
      const nextQsOnlineData = tf.tidy(() => this.brain.predict(nextStates).arraySync());
      const nextQsTargetData = tf.tidy(() => this.brain.predictTarget(nextStates).arraySync());

      // Q-spread: mean of (max_q - min_q) per sample — near 0 means model has collapsed
      // to predicting the same value for all actions regardless of state.
      const qSpreadMean = currentQsData.reduce((acc, q) =>
        acc + Math.max(...q) - Math.min(...q), 0) / currentQsData.length;

      // Food visibility: fraction of batch states with at least one food tile (channel 1).
      const nc = this.numChannels;
      let foodVisibleCount = 0;
      for (const e of batch) {
        for (let p = 1; p < e.state.length; p += nc) {
          if (e.state[p] > 0) { foodVisibleCount++; break; }
        }
      }
      const foodVisibleFrac = foodVisibleCount / batch.length;

      for (let i = 0; i < batch.length; i++) {
        const { action, reward, done, discount = this.gamma } = batch[i];
        let target = reward;
        if (!done) {
          const nextOnline = nextQsOnlineData[i];
          const bestNextAction = nextOnline.indexOf(Math.max(...nextOnline));
          target += discount * nextQsTargetData[i][bestNextAction];
        }
        currentQsData[i][action] = target;
      }

      targets = tf.tensor2d(currentQsData);
      const result = await this.brain.trainOnBatch(states, targets);

      if (this.epsilon > this.epsilonMin) {
        this.epsilon = Math.max(this.epsilonMin, this.epsilon * this.epsilonDecay);
      }
      this.stepCount++;
      if (this.stepCount % this.targetSyncInterval === 0) this.brain.syncTargetModel();
      if (result?.history?.loss) this.lastLoss = result.history.loss[0];

      if (this.onTrainStep) {
        const rewards = batch.map(e => e.reward);
        const mean = rewards.reduce((a, b) => a + b, 0) / rewards.length;
        const std  = Math.sqrt(rewards.map(r => (r - mean) ** 2)
                               .reduce((a, b) => a + b, 0) / rewards.length);
        const actionCounts = Array(this.numActions).fill(0);
        batch.forEach(e => actionCounts[e.action]++);
        this.onTrainStep({
          stepCount:  this.stepCount,
          loss:       this.lastLoss,
          epsilon:    this.epsilon,
          bufferSize: this.buffer.size,
          bufferMax:  this.buffer.maxSize,
          prioritySize: this.buffer.prioritySize,
          batchSize:  batch.length,
          nPriority:  batch.filter(e => Math.abs(e.reward) >= this.buffer.priorityThreshold).length,
          nTerminal:  batch.filter(e => e.done).length,
          rewardMean: mean,
          rewardStd:  std,
          rewardMin:  Math.min(...rewards),
          rewardMax:  Math.max(...rewards),
          actionCounts,
          qSpreadMean,
          foodVisibleFrac,
        });
      }
    } finally {
      states?.dispose();
      nextStates?.dispose();
      targets?.dispose();
      this._training = false;
    }
  }

  setBufferSize(size) {
    this.buffer.setMaxSize(size);
  }
}
