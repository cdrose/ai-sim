import * as tf from '@tensorflow/tfjs';

// Huber loss: quadratic for |error| <= delta, linear beyond.
// Prevents the squared gradient explosion of MSE when Q-value targets
// are large (e.g. early training with high-reward eating events).
const huberLoss = (yTrue, yPred) => {
  const delta = 1.0;
  const error = yTrue.sub(yPred);
  const absError = error.abs();
  const quadratic = absError.minimum(delta);
  const linear = absError.sub(quadratic);
  return quadratic.square().mul(0.5).add(linear.mul(delta)).mean();
};

export class Brain {
  constructor(gridSize = 7, numActions = 5, numChannels = 5) {
    this.gridSize = gridSize;
    this.numActions = numActions;
    this.numChannels = numChannels;
    this.model = this._buildModel();
    this.targetModel = this._buildModel();
    this.syncTargetModel();
  }

  _buildModel() {
    const model = tf.sequential();
    model.add(tf.layers.conv2d({
      inputShape: [this.gridSize, this.gridSize, this.numChannels],
      filters: 16, kernelSize: 3, padding: 'same', activation: 'relu'
    }));
    model.add(tf.layers.conv2d({
      filters: 32, kernelSize: 3, padding: 'same', activation: 'relu'
    }));
    model.add(tf.layers.flatten());
    model.add(tf.layers.dense({ units: 64, activation: 'relu' }));
    model.add(tf.layers.dense({ units: this.numActions }));
    // Huber loss is linear for large errors (|e| > delta) and quadratic for
    // small ones, preventing the squared gradient explosion that causes MSE
    // to plateau at a high value when Q-value targets are large early in
    // training.
    model.compile({ optimizer: tf.train.adam(0.0003), loss: huberLoss });
    return model;
  }

  syncTargetModel() {
    const weights = this.model.getWeights();
    this.targetModel.setWeights(weights.map(w => w.clone()));
  }

  predict(stateTensor) {
    return tf.tidy(() => this.model.predict(stateTensor));
  }

  predictTarget(stateTensor) {
    return tf.tidy(() => this.targetModel.predict(stateTensor));
  }

  async trainOnBatch(states, targets) {
    return await this.model.fit(states, targets, { epochs: 1, verbose: 0 });
  }

  // Weights as plain JSON ({ shape, values } per tensor), loadable in the
  // browser or in Node without a file-system model handler.
  exportWeights() {
    return {
      gridSize: this.gridSize, numChannels: this.numChannels, numActions: this.numActions,
      weights: this.model.getWeights().map(w => ({ shape: w.shape, values: Array.from(w.dataSync()) })),
    };
  }

  importWeights(json) {
    if (json.gridSize !== this.gridSize || json.numChannels !== this.numChannels ||
        json.numActions !== this.numActions) {
      throw new Error('Saved weights do not match this network\'s input/output shape');
    }
    const tensors = json.weights.map(w => tf.tensor(w.values, w.shape));
    this.model.setWeights(tensors);
    tensors.forEach(t => t.dispose());
    this.syncTargetModel();
  }

  dispose() {
    this.model.dispose();
    this.targetModel.dispose();
  }
}
