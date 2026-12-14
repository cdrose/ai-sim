# AI-Sim roadmap

**Long-term goal:** advanced learned behaviours, such as defensive flocking by herbivores and
pack hunting by predators.

**Aim:** get the most behavioural complexity from the fewest, simplest rules. Interesting
behaviour should emerge from simple mechanics and survival pressure, visibly, while you
watch the creatures learn. It shouldn't be scripted by special-case rules or rewarded directly.

**Strategy:** build up in stages. A stage starts only when every gate of the stage before it has
passed. Anything not in the current stage goes in the [ideas backlog](#ideas-backlog), not into
the code.

## Design principles

1. **Behaviour emerges; it isn't rewarded directly.** Rewards are limited to survival events
   (eating, killing, dying), plus potential-based shaping, which speeds up learning without
   changing which behaviour is best. If flocking appears, it should be because flocking keeps
   herbivores alive, not because a reward term pays for being near others.
2. **Every rule earns its place.** A mechanic is added only when an expert benchmark shows it
   unlocks a behaviour that wasn't possible without it. Prefer one general rule over several
   special cases: for example, "predators are harder to spot when they move slowly", rather
   than code that is specific to stalking.
3. **Simplify whenever possible.** A rule that turns out not to matter is removed. Every rule
   is listed in the [rules ledger](#rules-ledger) with its reason.
4. **Watchable learning.** A behaviour counts only if you can see it in the browser, and see it
   improve within a watching session (roughly 10–20 minutes), not only in headless metrics.

## Process

Every new mechanic or behaviour goes through the same steps, in order:

1. **Design as a preset.** New mechanics go in an environment preset (`src/sim/presets.js`) with
   defaults that leave existing presets unchanged, so earlier results stay reproducible.
2. **Prove it with experts first.** Write or extend an `expert` policy that uses only what the
   network sees. Show with `scripts/bench.mjs` (at least 3 seeds) that the behaviour clearly beats
   the version without it. If it doesn't, the mechanic is wrong and no training happens.
3. **Train.** Run DQN with `scripts/train.mjs --save`.
4. **Evaluate frozen.** Use the saved weights with `--minutes 0 --eval-minutes 10` and ε = 0, on
   at least 3 seeds the training run didn't use. Compare with the expert and random baselines.
5. **Watch** it in the browser: the behaviour is recognisable, and improvement shows in the
   behaviour charts within a watching session.
6. **Record** the numbers in the [results log](#results-log), with the run names.
7. **Tick** the item when its gate passes. Commit with tests. Update the rules ledger if a rule
   was added, changed or removed.

Ground rules:

- One change at a time. Each run changes one thing from the last, so a result can be traced to its cause.
- Numbers, not impressions. A gate passes on frozen-evaluation metrics, not on how the browser looks.
- Seeds and spread. Report mean ± spread over seeds. A difference inside the spread counts as no difference.
- Defaults stay stable. Change defaults only deliberately, and re-run the affected baselines when you do.

## Measures

The headless runner reports these per creature-minute alive, so they don't depend on population size:

| species | primary | secondary |
|---|---|---|
| herbivore | deaths/min (starved + eaten) | eats/min, lifespan, mean energy |
| predator | kills/min, starved/min | population held without respawn, mean energy |

Eats/min above about 6 is not better in itself: food eaten near full energy is partly wasted, because energy caps at 100.

---

## Stage 0: Tooling and correctness ✅

- [x] Fix DQN correctness: terminal transitions, Double DQN, unclipped rewards, potential-based shaping, Markov rewards, replay-buffer crash, tensor leaks
- [x] Remove `node_modules`/`dist` from git history; add `.gitignore`
- [x] Shared `Simulation` for browser and headless; batched action selection
- [x] Headless runner with behaviour metrics (`npm run train`)
- [x] Baseline policies: `random`, `heuristic`, `expert` (view-limited)
- [x] Environment presets
- [x] Frozen evaluation phase; save and load weights
- [x] Benchmark matrix runner (`scripts/bench.mjs`)
- [x] Behaviour charts in the browser sidebar

## Stage 1: The basics, in the default environment ⏳

Can each species learn its basic survival skill as well as the expert, in frozen evaluation?

- [ ] **Foraging.** Herbivore DQN vs expert predators, preset `default`. Gate: herbivore starved/min within the expert's spread (expert 0.19 ± 0.06). *2026-12-14: fails, 0.42 at ε = 0 (heuristic level); after experiments 1–2, 0.26 ± 0.06.*
- [ ] **Foraging under scarcity.** Same, preset `scarce`. Gate: starved/min within the expert's spread (expert 0.60 ± 0.11).
- [ ] **Hunting.** Predator DQN vs expert herbivores, preset `default`. Gate: at least 90% of the expert's kills/min (expert 2.55), starved/min ≤ 0.05. *2026-12-14: fails, 0.86 kills/min (below the heuristic's 2.07); after experiments 1–2, 1.55 ± 0.20.*
- [ ] **Joint training.** Both species DQN, preset `default`. Gate: no collapse over 120 sim-minutes; each species stays above its heuristic baseline throughout.
- [ ] **Robustness.** Policies trained on `default` and evaluated on `abundant` and `crowded` stay above the heuristic baseline.

**Next experiments**, one at a time, in this order. Each is re-evaluated against the gates above:

1. [x] **Discount horizon.** *Done 2026-12-14: kept. Predators improved (0.86 → 1.34 kills/min); herbivores showed no clear change. See the results log.* γ = 0.95 per *decision*, so the effective horizon is about 20 decisions: about 3.6 s for a predator (0.18 s per move) and about 10 s for a herbivore. Starvation, about 60–100 s away, is invisible to both, and searching for prey that isn't in view is barely worth anything. Fix: discount per second instead, γ_decision = γ_sec^moveDuration, with a horizon of about 30–60 s. This also keeps the horizon in seconds when a preset changes speeds.
2. [x] **Remove direct behaviour rewards** (see the hygiene list below). The predator `crowd` penalty fires whenever respawns place predators together. *Done 2026-12-14: removed. Both species slightly better (inside the spread), with five fewer rules. See the results log.*
3. [ ] **Greedy loops.** If ε = 0 is still worse than ε = 0.05 after 1–2, check for oscillation when nothing is in view. Fix in the environment or observation rather than with a rule; memory ideas are in the backlog.
4. [x] **Predation noise in foraging.** Measure foraging learning with `random` predators, to separate foraging skill from deaths that no behaviour can avoid. *Done 2026-12-14: predation noise is not the cause. With almost no predation, DQN herbivores still starve twice as often as the heuristic (0.27 vs 0.12/min). Foraging learning itself is weak.*

Learning-environment hygiene. Each item is decided (keep, change or remove) with a run that shows the effect:

- [ ] Terrain rewards: water and danger tiles only change rewards and have no physical effect. Either give them an effect or remove the penalties.
- [x] Direct behaviour rewards (`flock`, `crowd`, `predatorNear`, predator `crowd`, `missedAttack`): these script behaviour and change which behaviour is best (principle 1). Remove each one unless a run shows learning fails without it. *Removed 2026-12-14 (experiment 2).*
- [ ] ε schedule: ε decays per batch, so the schedule depends on the training rate. Consider decaying per transition or per sim-minute.
- [ ] Browser training rate: the browser trains once per frame, the headless runner once per 4 transitions. Match them, or document the difference.
- [ ] Browser can load trained weights (`runs/models/*.json`), so it starts from trained brains.
- [ ] Watchability: from scratch in the browser, herbivore foraging improves visibly within a watching session (principle 4). If it doesn't, look at the browser's training rate and ε schedule.

## Stage 2: Evasion ⛔ (blocked until Stage 1 passes)

In the default mechanics, predators are 2.8× faster and retry a missed attack every move, so avoidance has no effect on herbivore deaths. The `pursuit` preset (equal speeds, 1.5 s pause after a miss) makes avoidance pay: in expert benchmarks, predation drops from 0.63 to 0.04 eaten/min.

- [ ] **Predator balance in `pursuit`.** Expert predators starve against alert prey (0.18 kills/min). Tune until expert predators hold their population without respawns, while avoidance still clearly pays. The gate is checked with experts.
- [ ] **Learned avoidance.** Herbivore DQN vs expert predators on the balanced preset. Gate: eaten/min within the expert's spread, and clearly below the "ignore predators" expert.
- [ ] **Learned pursuit.** Predator DQN vs expert herbivores on the balanced preset. Gate: at least 90% of expert kills/min.
- [ ] **Joint training** on the balanced preset stays stable (no collapse, no extinction cycles).

## Stage 3: Stalking ⛔

Mechanics: a speed choice (walk, sprint, stay), plus one general rule: *moving fast makes a creature easier to see* (a walking creature is visible at about 2 tiles, a sprinting one at 6). This applies to both species. Try that alone first. Add an energy cost for sprinting only if the experts show it's needed (principle 2).

- [ ] Preset `stalking` built on the balanced `pursuit`; action space extended (17 actions); detection rule applied to the observation and to `_scanView`
- [ ] Expert gate: a stalking expert (walk in, burst from 2–3 tiles) clearly beats a charging expert (sprint from first sight)
- [ ] Herbivore expert updated for the detection rule; vigilance trade-off checked
- [ ] Predator DQN learns to stalk. Gate: kills/min within the stalking expert's spread; the share of kills that start from a walking approach rises during training

## Stage 4: Defensive flocking ⛔

Requires a mechanic where groups protect: for example shared vigilance (alarm when any group member detects a predator), confusion (lower attack odds in groups), or a pause after a miss long enough that groups cause escapes.

- [ ] Expert gate: a flocking expert has clearly lower eaten/min than a solitary expert
- [ ] Herbivore DQN learns to flock. Gate: group size under threat and eaten/min both match the flocking expert's

## Stage 5: Pack hunting ⛔

Requires that a lone predator rarely succeeds but a coordinated pair does: for example flush-and-ambush under the stalking rules, or attack odds that rise with the number of predators nearby.

- [ ] Expert gate: a coordinated pair of experts clearly beats two independent experts
- [ ] Predator DQN learns cooperation (may need the observation or architecture changes from the backlog)

---

## Rules ledger

Every rule in the simulation, so complexity stays visible. **Candidate** marks rules to test for removal or replacement under the design principles.

Removed so far: direct behaviour rewards (flock, crowd, predator nearby, predator crowd, missed attack), 2026-12-14, experiment 2.

**World**

| rule | values | why |
|---|---|---|
| Grid of grass, water and danger tiles | 3–5 water blobs, 2–3 danger blobs | terrain variety (**candidate**: has no physical effect, see Stage 1) |
| Food sits in soft clusters and regrows after being eaten | density per preset, regrow time 15 s, faster next to food | foraging needs search; clusters reward knowing where to look |
| Respawn floors | herbivores < 20 → +20, predators < 5 → +5 | keeps training going (**candidate**: replace with reproduction later) |

**Creatures**

| rule | values | why |
|---|---|---|
| Energy drains over time; death at 0 | herbivore 3/s of 100, predator 1.5/s of 150 | survival pressure |
| One move per decision, 8 directions, diagonals cost the same | herbivore 0.5 s/tile, predator 0.18 s/tile (`pursuit`: 0.5) | movement |
| View | 13×13 tiles around self: tile type, food, herbivores, predators, own energy | perception; experts see the same |
| Herbivore eats food on its tile when below 85% energy | +30 energy | foraging |
| Predator attacks the nearest herbivore within 1.5 tiles when below 80% energy | success chance 1/(1 + 0.4 × herbivores within 5 tiles), +80 energy | hunting; groups dilute risk |
| Pause after a missed attack | 0 s by default (`pursuit`: 1.5 s) | makes misses, and so groups, matter |

**Rewards**

| rule | values | why |
|---|---|---|
| Herbivore eats | +0.5 × (1 to 2, higher when hungrier) | survival event |
| Predator kills | +1.0 | survival event |
| Death | −1.0, ends the episode | survival event |
| Distance-to-nearest-food/prey shaping | potential-based, 0.05 per tile | speeds learning without changing the best policy |
| Water −0.1, danger −0.2 | per step | **candidate**: penalty with no physical cause |

---

## Ideas backlog

Not scheduled. Move an item into a stage only when that stage needs it.

**Mechanics**
- Stamina bar for sprinting (alternative or addition to the detection rule)
- Energy cost per tile, scaled with speed
- Reproduction (energy threshold → offspring) instead of respawn floors; real population dynamics
- Food that runs out locally, such as grazing pressure and migration
- Terrain with physical effects: water slows movement, danger drains energy

**Observation and model**
- Velocity or "moving fast" input, since a single frame can't show motion
- Frame stacking or a recurrent network for memory (exploration and pursuit currently have none)
- Larger or variable view; a separate view radius per species
- Dueling DQN, n-step returns, prioritised replay
- Separate networks per role, or shared weights with a role input

**Training**
- ε decay per transition or per sim-time
- Curriculum: train in easy presets, then harder ones
- Self-play snapshots: train against frozen copies of past opponents to avoid arms-race cycling
- Evaluate against several opponent types (random, heuristic, expert, DQN)

**Tooling and UI**
- Preset picker in the browser
- Browser ε sliders don't follow ε as it decays during training (they show the start value); dragging one overwrites the trained ε
- Deploy workflow uses Node 20; local tests run on Node 24
- Charts of results-log history

---

## Results log

Newest first. Benchmarks are mean ± half-range over seeds, 20 sim-minutes unless stated. The runner records the
mean of the last quarter of the windows, or the evaluation windows when there is an evaluation phase.

### 2026-12-14: Experiment 2 (no direct behaviour rewards) and the foraging diagnostic

Experiment 2 trained with `flock`, `crowd`, `predatorNear`, predator `crowd` and `missedAttack` set to 0
(`--herb-rewards` / `--pred-rewards`); everything else as in experiment 1, same training seeds (11, 12).
The diagnostic trained a herbivore with the experiment 1 rewards against `random` predators (seed 11),
so that almost no deaths are predation. All frozen evaluations at ε = 0 on seeds 21–23, 10 sim-minutes.
Runs: `R-default-herbdqn`, `R-default-preddqn`, `D-default-herbdqn-randpred`; evaluations `rev*`, `rep*`,
`dev*`, `devx*`, `gevr*`; references `refrp*`.

Experiment 2, vs expert opponents:

| test | experiment 1 | no direct rewards | heuristic | expert |
|---|---|---|---|---|
| herbivore starved/min | 0.35 ± 0.09 | 0.26 ± 0.06 | 0.29 | 0.17 |
| herbivore eaten/min | 1.31 ± 0.04 | 1.26 ± 0.01 | | |
| predator kills/min | 1.34 ± 0.32 | 1.55 ± 0.20 | 2.07 | 2.65 |
| predator starved/min | 0.20 ± 0.07 | 0.13 ± 0.05 | 0.05 | 0.00 |

Foraging diagnostic, herbivores vs `random` predators (eaten/min ≤ 0.09 for every policy):

| herbivore | eats/min | starved/min | lifespan |
|---|---|---|---|
| random | 1.18 ± 0.28 | 1.32 ± 0.07 | 37 s |
| DQN trained vs expert predators (exp. 1) | 5.38 ± 0.32 | 0.32 ± 0.08 | 130 s |
| DQN trained vs random predators | 5.72 ± 0.58 | 0.27 ± 0.12 | 154 s |
| heuristic | 6.81 ± 0.16 | **0.12 ± 0.02** | 160 s |
| expert | 7.84 ± 0.05 | 0.17 ± 0.01 | 239 s |

The herbivore trained vs random predators scores 0.31 ± 0.09 starved/min when evaluated vs expert predators.

Findings:

- **Direct rewards removed.** Both species moved the right way, but inside the spread. The rules did not help
  learning, so they go (principles 1 and 3).
- **Predation noise is not what holds foraging back.** With almost no predation, the DQN herbivore still
  starves more than twice as often as the heuristic, which just walks to the nearest visible food when hungry.
  Training without predators hardly helped (0.27 vs 0.32). The weakness is in foraging learning itself.
- **Expert vs heuristic.** Against random predators the heuristic forages slightly better than the expert
  (0.12 vs 0.17 starved/min); the expert's threat terms cost it a little when there is no real threat.
  The foraging gate's reference should be the better of the two.
- **Next:** experiment 3 (greedy loops at ε = 0) and a look at what the herbivore observes: whether its own
  hunger is visible enough for it to switch between seeking food and not.

### 2026-12-14: Experiment 1, discount per second (0.975/s) instead of 0.95 per decision

Same presets, training seeds (11 and 12), length and settings as the first evaluation; only the
discount changed. Frozen evaluation on seeds 21–23.
Runs: `G-default-herbdqn`, `G-default-preddqn`; evaluations `gevd*`, `gevp*`.

| test | before (per decision) | after (per second) | heuristic | expert |
|---|---|---|---|---|
| herbivore starved/min, ε = 0 | 0.42 ± 0.03 | 0.35 ± 0.09 | 0.29 | 0.17 |
| herbivore starved/min, ε = 0.05 | 0.30 ± 0.02 | 0.44 ± 0.15 | | |
| predator kills/min, ε = 0 | 0.86 ± 0.19 | **1.34 ± 0.32** | 2.07 | 2.65 |
| predator starved/min, ε = 0 | 0.33 ± 0.05 | 0.20 ± 0.07 | 0.05 | 0.00 |

Findings:

- **Predators:** about 55% more kills and fewer starvations. A real improvement, but still well below the heuristic.
- **Herbivores:** the changes are inside the spread, so no clear effect. Their training curve dipped mid-run (starved/min 0.15 at minute 42, then 0.43 at minute 54) while loss rose steadily.
- **Kept:** the per-second discount is principled (the horizon is in seconds whatever the speeds), and it helps predators.
- **Caveat:** each species was trained once (one training seed), so differences between training runs are not yet measured.

### 2026-12-14: First Stage 1 evaluation. All gates fail

Trained 60 sim-minutes (ε decays to 0.1), saved, then evaluated frozen for 10 sim-minutes on
seeds 21–23. References are run on the same seeds.
Runs: `L-default-herbdqn`, `L-default-preddqn`, `L-pursuit-herbdqn`; evaluations `evd*`, `evp*`, `evq*`, `ref*`.

Foraging, `default`, vs expert predators:

| herbivore | eats/min | starved/min | eaten/min |
|---|---|---|---|
| DQN, ε = 0 | 3.59 ± 0.23 | **0.42 ± 0.03** | 1.29 ± 0.09 |
| DQN, ε = 0.05 | 3.96 ± 0.16 | 0.30 ± 0.02 | 1.31 ± 0.05 |
| heuristic | 4.44 ± 0.87 | 0.29 ± 0.14 | 1.39 ± 0.08 |
| expert | 5.43 ± 0.50 | 0.17 ± 0.07 | 1.37 ± 0.11 |

Hunting, `default`, vs expert herbivores:

| predator | kills/min | starved/min | population (of 16) |
|---|---|---|---|
| DQN, ε = 0 | **0.86 ± 0.19** | 0.33 ± 0.05 | 10 |
| DQN, ε = 0.05 | 0.76 ± 0.13 | 0.37 ± 0.05 | 9 |
| heuristic | 2.07 ± 0.04 | 0.05 ± 0.05 | 8 |
| expert | 2.65 ± 0.03 | 0.00 ± 0.00 | 15 |

Avoidance, `pursuit`, vs expert predators (not a Stage 1 gate; recorded for later):

| herbivore | eaten/min | starved/min | deaths/min |
|---|---|---|---|
| DQN, ε = 0 | 0.39 ± 0.12 | 0.22 ± 0.08 | 0.60 ± 0.20 |
| expert ignoring predators | 0.76 ± 0.08 | 0.23 ± 0.18 | 0.98 ± 0.20 |
| heuristic | 0.24 ± 0.09 | 0.09 ± 0.04 | 0.33 ± 0.05 |
| expert | 0.04 ± 0.02 | 0.28 ± 0.07 | 0.32 ± 0.07 |

Findings:

- **Herbivore foraging** is at heuristic level at best, short of the expert. With ε = 0 it is worse than with ε = 0.05. A deterministic policy with no memory probably loops when no food is in view.
- **Predator hunting** is far below even the heuristic (0.86 vs 2.07 kills/min); predators starve. This is the biggest gap.
- **Avoidance in `pursuit`** is partly learned: about half of the "ignore predators" predation, but well short of the heuristic.
- Earlier "DQN matches the heuristic" results were measured against heuristic predators while still training. Frozen evaluation against experts is the stricter test, and it shows the gap.
- **Confound:** in `default`, herbivore deaths come mostly from predation, which no behaviour can avoid. Episodes are short (about 35 s) and the death penalty is close to random noise, which likely slows foraging learning.

### 2026-12-14: Baseline benchmarks (runs `pre-*`, `pb-*`, `ev-*`)

Herbivore policies vs expert predators:

| preset | herbivore | eats/min | starved/min | eaten/min | lifespan |
|---|---|---|---|---|---|
| default | random | 0.75 ± 0.14 | 0.97 ± 0.06 | 1.23 ± 0.16 | 28 s |
| default | heuristic | 4.66 ± 0.45 | 0.26 ± 0.05 | 1.30 ± 0.22 | 39 s |
| default | expert | 5.23 ± 0.29 | 0.19 ± 0.06 | 1.34 ± 0.11 | 40 s |
| scarce | expert | 2.40 ± 0.36 | 0.60 ± 0.11 | 1.33 ± 0.05 | 31 s |
| abundant | expert | 7.32 ± 0.46 | 0.06 ± 0.03 | 1.25 ± 0.09 | 46 s |
| crowded | expert | 3.82 ± 0.48 | 0.62 ± 0.11 | 0.45 ± 0.00 | 57 s |
| predators | expert | 6.00 ± 0.25 | 0.06 ± 0.02 | 2.10 ± 0.09 | 28 s |

Predator policies vs expert herbivores, preset `default`:

| predator | kills/min | starved/min | population (of 16) |
|---|---|---|---|
| random | 0.02 ± 0.02 | 0.59 ± 0.04 | 5 (respawn floor) |
| heuristic | 1.96 ± 0.37 | 0.04 ± 0.05 | 6 |
| expert | 2.55 ± 0.13 | 0.00 ± 0.01 | 15 |

Mechanics findings:

- In the default mechanics, predator avoidance has **no effect**. Removing it from the expert leaves eaten/min unchanged, and random herbivores are eaten at the same rate. Herbivore deaths are set by predator appetite.
- `evasion` (predators 1.25× faster, 1.5 s pause after a miss): predation falls to about 0.75/min, but avoidance still barely matters.
- `pursuit` (equal speeds): an avoiding expert is eaten 0.04/min (lifespan 182 s), versus 0.63/min (82 s) for an expert that ignores predators. Expert predators starve (0.18 kills/min).

### Earlier: first DQN results (seed 1, measured during training at ε = 0.1)

- Herbivore DQN vs heuristic predators: 6.50 eats/min, 0.10 starved/min, lifespan 126 s
- Both DQN: herbivores 6.72 eats/min, 0.11 starved/min; predators 1.80 kills/min
