// Named environment configurations. Each one puts pressure on a different
// behaviour, so learned policies can be checked against the same conditions
// the hand-written benchmarks were run in.
//   world: settings applied to the World before init() (food layout depends on them)
//   sim:   population settings for the Simulation (see DEFAULT_SIM_CONFIG)

export const PRESETS = {
  default: {
    description: 'Baseline balance: moderate food, moderate predation',
    world: { foodDensity: 0.015, foodRegrowTime: 15 },
    sim: {},
  },
  scarce: {
    description: 'Food scarcity: efficient foraging and competition for food',
    world: { foodDensity: 0.007, foodRegrowTime: 25 },
    sim: {},
  },
  abundant: {
    description: 'Plentiful food: predation is the main risk, so avoidance matters most',
    world: { foodDensity: 0.04, foodRegrowTime: 10 },
    sim: {},
  },
  crowded: {
    description: 'Herbivore overpopulation: many foragers competing for the same food',
    world: { foodDensity: 0.015, foodRegrowTime: 15 },
    sim: { initialHerbs: 160, minHerbs: 80, respawnHerbs: 40 },
  },
  predators: {
    description: 'High predation pressure: many hunters, plentiful food',
    world: { foodDensity: 0.03, foodRegrowTime: 12 },
    sim: { initialPreds: 35, minPreds: 20, respawnPreds: 10 },
  },
  // Variants where escape and numbers matter. In the presets above predators are
  // 2.8× faster than herbivores and may retry a missed attack on every move, so
  // herbivore deaths are set by predator appetite, not herbivore behaviour.
  evasion: {
    description: 'Predators only slightly faster (1.25×) and pause after a miss: escape is possible',
    world: { foodDensity: 0.015, foodRegrowTime: 15 },
    sim: { creatures: { predator: { moveDuration: 0.4, attackCooldown: 1.5 } } },
  },
  herd: {
    description: 'Evasion plus a long pause after a miss, so groups (which cause misses) protect',
    world: { foodDensity: 0.015, foodRegrowTime: 15 },
    sim: { creatures: { predator: { moveDuration: 0.4, attackCooldown: 4 } } },
  },
  pursuit: {
    description: 'Equal speeds: a lone predator cannot run down an alert herbivore; cornering or teamwork can',
    world: { foodDensity: 0.015, foodRegrowTime: 15 },
    sim: { creatures: { predator: { moveDuration: 0.5, attackCooldown: 1.5 } } },
  },
};

export function getPreset(name) {
  const p = PRESETS[name];
  if (!p) throw new Error(`Unknown preset '${name}' (known: ${Object.keys(PRESETS).join(', ')})`);
  return p;
}

// Apply a preset's world settings; call before world.init().
export function applyWorldPreset(world, preset) {
  Object.assign(world, preset.world);
}
