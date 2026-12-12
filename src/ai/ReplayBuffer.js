// Experiences hold plain Float32Array states (not tensors), so the buffer owns
// no GPU memory and nothing needs disposing: an evicted experience is simply
// garbage-collected once no pool references it. This also lets the priority
// pool safely keep references to experiences the main buffer has evicted.

// Minimum |reward| for an experience to count as a rare event (eating, a kill,
// a death) and enter the priority pool. Per-step shaping and flocking rewards
// are well below this, so the pool holds only the sparse signals.
const PRIORITY_THRESHOLD = 0.5;
// Priority pool capped at this fraction of the main buffer.
const PRIORITY_MAX_FRACTION = 0.1;

export class ReplayBuffer {
  constructor(maxSize = 500, { priorityThreshold = PRIORITY_THRESHOLD } = {}) {
    this.maxSize = maxSize;
    this.priorityThreshold = priorityThreshold;
    this.buffer = [];
    this.index = 0; // total pushes; next write slot is index % maxSize
    this._priority = [];
    this._priorityIndex = 0;
    this._priorityMax = Math.max(50, Math.floor(maxSize * PRIORITY_MAX_FRACTION));
  }

  push(experience) {
    if (this.buffer.length < this.maxSize) {
      this.buffer.push(experience);
    } else {
      this.buffer[this.index % this.maxSize] = experience;
    }
    this.index++;

    if (Math.abs(experience.reward) >= this.priorityThreshold) {
      if (this._priority.length < this._priorityMax) {
        this._priority.push(experience);
      } else {
        this._priority[this._priorityIndex % this._priorityMax] = experience;
      }
      this._priorityIndex++;
    }
  }

  // Draw `priorityFrac` of the batch from the rare-event pool (if populated),
  // the remainder uniformly from the main buffer. Kept modest because
  // oversampling without importance weights biases the value estimates.
  sample(batchSize, priorityFrac = 0.25) {
    const n = Math.min(batchSize, this.buffer.length);
    const nPriority = Math.min(Math.floor(n * priorityFrac), this._priority.length);
    const nUniform = n - nPriority;

    const pick = (arr, count) => {
      const sampled = [];
      const used = new Set();
      while (sampled.length < count) {
        const i = Math.floor(Math.random() * arr.length);
        if (!used.has(i)) { used.add(i); sampled.push(arr[i]); }
      }
      return sampled;
    };

    return [...pick(this.buffer, nUniform), ...pick(this._priority, nPriority)];
  }

  get size() { return this.buffer.length; }
  get prioritySize() { return this._priority.length; }

  // Entries in insertion order, oldest first (the buffer is circular once full).
  _chronological(arr, writeIndex, max) {
    if (arr.length < max) return arr.slice();
    const start = writeIndex % max;
    return [...arr.slice(start), ...arr.slice(0, start)];
  }

  setMaxSize(newMax) {
    const ordered = this._chronological(this.buffer, this.index, this.maxSize);
    this.buffer = ordered.slice(-newMax);
    this.maxSize = newMax;
    this.index = this.buffer.length;

    const pOrdered = this._chronological(this._priority, this._priorityIndex, this._priorityMax);
    this._priorityMax = Math.max(50, Math.floor(newMax * PRIORITY_MAX_FRACTION));
    this._priority = pOrdered.slice(-this._priorityMax);
    this._priorityIndex = this._priority.length;
  }
}
