# AI-Sim

A browser-based 2D world simulation demonstrating **client-side AI inference and training** using TensorFlow.js. Published as a GitHub Page.

## What it does

Two species of creatures live in a tile-based world rendered on Canvas 2D:
- 🌿 **Herbivores** — seek food, flock with each other, flee predators
- 🦊 **Predators** — hunt herbivores, hold territory

Each species shares a **CNN brain** (TensorFlow.js) trained in-browser via **Deep Q-Network (DQN)**. Creatures perceive a 13×13 tile grid around them and learn which of 8 moves (N, NE, E, SE, S, SW, W, NW) maximise their rewards.

## Player controls

Use the sidebar toolbar to:
- 🌱 Paint food sources
- 🟩🟦🟥 Paint terrain (grass / water / danger zones)
- Spawn or clear creature populations
- Adjust simulation speed and exploration rate (epsilon)

## Tech stack

- [TensorFlow.js](https://www.tensorflow.org/js) — in-browser ML
- Canvas 2D — rendering
- [Vite](https://vitejs.dev/) — build & dev server
- GitHub Actions — CI/CD to GitHub Pages

## Development

```bash
npm install
npm run dev       # local dev server
npm run build     # production build → dist/
```

Push to `main` to deploy automatically to GitHub Pages.

## Headless training

`npm run train` runs the same simulation in Node with no rendering, far faster than real time,
and prints behavioural metrics per minute of simulated time: herbivore eats, starvation and
predation per creature-minute, predator kills, lifespans, ε, loss and Q-spread. Each window is
also written to `runs/<name>.jsonl`.

```bash
npm run train -- --minutes 30                                    # train both species with DQN
npm run train -- --herb dqn --pred heuristic --minutes 60 --seed 1
npm run train -- --herb heuristic --pred heuristic --backend cpu  # hand-written reference policy
npm run train -- --herb random --pred random --backend cpu        # floor baseline
```

Training needs the native backend, `@tensorflow/tfjs-node` (an optional dependency). If npm
blocked its install script, approve it once with
`npm install-scripts approve @tensorflow/tfjs-node` and then `npm rebuild @tensorflow/tfjs-node`.
Baselines don't use the network, so they run on `--backend cpu`.

A herbivore must eat about 6 times a minute to survive (drain 3/s, 30 energy per food), and a
predator needs about 1.1 kills a minute.

### Policies, presets and evaluation

Each species can run `dqn`, `random`, `heuristic` (simple rules) or `expert` (near-optimal
rules that see only the same 13×13 view and energy as the network, so they are a fair target).

`--preset` picks an environment from `src/sim/presets.js`:

| preset | pressure |
|---|---|
| `default` | baseline balance |
| `scarce` | little food: foraging efficiency and competition |
| `abundant` | plentiful food: predation is the main risk |
| `crowded` | herbivore overpopulation |
| `predators` | many hunters |
| `evasion`, `herd` | predators only 1.25× faster and pause after a missed attack |
| `pursuit` | equal speeds: alert herbivores can escape a lone predator |

In the first five, predators are 2.8× faster than herbivores and retry a missed attack every
move, so herbivore deaths are set by predator appetite and avoiding predators doesn't help.
Use `pursuit` when escape and cooperation should matter.

```bash
# train 60 sim-minutes, save the weights, then measure 10 minutes greedily (no training, ε = 0)
npm run train -- --preset pursuit --herb dqn --pred expert --minutes 60 --eval-minutes 10 --save
# re-evaluate saved weights on another seed
npm run train -- --herb dqn --pred expert --minutes 0 --eval-minutes 10 \
  --load-herb runs/models/NAME.herb.json --seed 5
# benchmark matrix (policies × presets × seeds) in parallel, with mean ± spread
node scripts/bench.mjs --herb random,heuristic,expert --pred expert --preset default,pursuit --seeds 1,2,3
```
