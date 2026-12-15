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

- [x] **Foraging.** Herbivore DQN vs expert predators, preset `default`. Gate: herbivore starved/min within the expert's spread (expert 0.19 ± 0.06). *2026-12-14: fails, 0.42 at ε = 0 (heuristic level); after experiments 1–2, 0.26 ± 0.06. 2026-12-15: passes with stronger food shaping (experiment 6): 0.20 ± 0.03 on both training seeds.*
- [x] **Foraging under scarcity.** Same, preset `scarce`. Gate: starved/min within the expert's spread (expert 0.60 ± 0.11). *2026-12-15: passes. Herbivores trained on `default` score 0.57 / 0.61 on `scarce`; trained on `scarce` itself, 0.57 / 0.76 (one seed fails). The heuristic (0.64) is also inside the spread, so this gate is weak.*
- [ ] **Hunting.** Predator DQN vs expert herbivores, preset `default`. Gate: at least 90% of the expert's kills/min (expert 2.55), starved/min ≤ 0.05. *2026-12-14: fails, 0.86 kills/min (below the heuristic's 2.07); after experiments 1–2, 1.55 ± 0.20.*
- [ ] **Joint training.** Both species DQN, preset `default`. Gate: no collapse over 120 sim-minutes; each species stays above its heuristic baseline throughout.
- [ ] **Robustness.** Policies trained on `default` and evaluated on `abundant` and `crowded` stay above the heuristic baseline. *2026-12-15: herbivores pass (abundant 0.04 / 0.08 starved/min, a tie with the heuristic's 0.05; crowded 0.53 / 0.50, better than the heuristic's 0.58). Predators not checked until hunting passes.*

**Next experiments**, one at a time, in this order. Each is re-evaluated against the gates above:

1. [x] **Discount horizon.** *Done 2026-12-14: kept. Predators improved (0.86 → 1.34 kills/min); herbivores showed no clear change. See the results log.* γ = 0.95 per *decision*, so the effective horizon is about 20 decisions: about 3.6 s for a predator (0.18 s per move) and about 10 s for a herbivore. Starvation, about 60–100 s away, is invisible to both, and searching for prey that isn't in view is barely worth anything. Fix: discount per second instead, γ_decision = γ_sec^moveDuration, with a horizon of about 30–60 s. This also keeps the horizon in seconds when a preset changes speeds.
2. [x] **Remove direct behaviour rewards** (see the hygiene list below). The predator `crowd` penalty fires whenever respawns place predators together. *Done 2026-12-14: removed. Both species slightly better (inside the spread), with five fewer rules. See the results log.*
3. [x] **Greedy loops.** If ε = 0 is still worse than ε = 0.05 after 1–2, check for oscillation when nothing is in view. Fix in the environment or observation rather than with a rule; memory ideas are in the backlog. *Done 2026-12-14: loops exist, but they're a symptom. Searching with no food in view is fine; the herbivore fails to walk to food it can see (it steps closer only about 50% of the time, vs 98% for the heuristic), and it sometimes oscillates between two food tiles. Adding ε = 0.05 doesn't fix it. The network can learn the skill by supervised learning (98.6%), so the RL signal is too weak: Q ≈ 2–4, while the gap between good and bad moves is 0.06–0.3. See the results log.*
5. [x] **Dueling network head** (value and advantage streams), to keep small action gaps from being swamped by the state value. One architectural change, no new simulation rule. *Done 2026-12-14: rejected and removed. No change for either species.*
6. [x] **Stronger food shaping.** The shaping step (0.05 per tile, so about 0.1 between a step toward food and a step away) is the main thing separating good moves from bad, and it's about the size of the TD noise. Shaping on the *nearest* food also breaks near-ties consistently: stepping toward the nearest food keeps it the nearest, so a stronger term should make the herbivore commit to a target instead of switching. Potential-based shaping doesn't change which policy is best, so raising `shapingK` (say to 0.2) is a learning aid, not a rule. Compare on two training seeds. *Done 2026-12-15: kept, herbivore `shapingK` is now 0.2. Starved/min 0.26 / 0.38 → 0.20 / 0.20 on the two seeds (inside the expert's spread), and target switches fell 2–3×. See the results log.*
7. [x] **Heading input.** A sixth view channel marks the tile in the direction of the last move, so a policy can learn to keep going. *Done 2026-12-15: no clear effect (one seed better, one worse); reversals halved. Kept as an option (`--heading`, off by default).*
8. [x] **Turning costs time** (with the heading input): each 45° of change from the last move adds `turnTime` seconds, a physical reason to commit. *Done 2026-12-15: with 0.1 s the DQN herbivore starves more (0.43 vs the heuristic's 0.32 under the same rule) and doesn't exploit it. Kept as an option (`turnTime`, 0 by default); it may matter again for evasion.*
9. [x] **Stronger prey shaping for predators.** Same change for `PRED_REWARDS.shapingK` (0.05 → 0.2); hunting is the gate still furthest off. Two training seeds. *Done 2026-12-15: rejected. Kills/min fell from 1.55 / 1.17 to 0.28 / 0.74 and predators starve. Kept at 0.05. See the results log.*
10. [x] **Foraging under scarcity** with the new shaping: evaluate the `scarce` gate. *Done 2026-12-15: passes (see the gate above).*
11. [ ] **Hunting diagnosis.** As in experiment 3 for herbivores, before another fix: probe the frozen predator for how often a hungry predator with prey in view steps closer to it, how often it switches targets, and where kills come from. Check whether stronger shaping failed because prey movement changes the potential regardless of what the predator does.

Training seeds differ a lot (two identical herbivore runs: 0.26 and 0.38 starved/min), so from here every experiment trains on at least two seeds (11 and 13).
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
| Turning time | `turnTime` s per 45° of change from the last move; 0 (off) by default | option, tested 2026-12-15 (experiment 8) |
| View | 13×13 tiles around self: tile type, food, herbivores, predators, own energy; optional sixth channel marking the last move's direction (`--heading`, off) | perception; experts see the same |
| Herbivore eats food on its tile when below 85% energy | +30 energy | foraging |
| Predator attacks the nearest herbivore within 1.5 tiles when below 80% energy | success chance 1/(1 + 0.4 × herbivores within 5 tiles), +80 energy | hunting; groups dilute risk |
| Pause after a missed attack | 0 s by default (`pursuit`: 1.5 s) | makes misses, and so groups, matter |

**Rewards**

| rule | values | why |
|---|---|---|
| Herbivore eats | +0.5 × (1 to 2, higher when hungrier) | survival event |
| Predator kills | +1.0 | survival event |
| Death | −1.0, ends the episode | survival event |
| Distance-to-nearest-food/prey shaping | potential-based; herbivore 0.2 per tile (since 2026-12-15), predator 0.05 | speeds learning without changing the best policy |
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
- Turning costs time (momentum): a move in a new direction takes longer than continuing straight. A physical
  version of "don't change your mind": it makes committing to a target genuinely better, and it may later make
  evasion interesting (agile prey out-turning faster predators). Needs the heading in the observation.
  Not as a reward penalty for changing direction (principle 1). *Built as an option 2026-12-15 (`turnTime`, off);
  didn't help foraging (experiment 8).*

**Observation and model**
- Velocity or "moving fast" input, since a single frame can't show motion
- Own last move or heading as an input, so a policy can learn to keep going. *Built as an option 2026-12-15 (`--heading`, off); no clear effect on foraging (experiment 7).*
- Frame stacking or a recurrent network for memory (exploration and pursuit currently have none)
- Larger or variable view; a separate view radius per species
- n-step returns, prioritised replay (dueling tried 2026-12-14: no effect)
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

### 2026-12-15: Experiment 9 (predator shaping, rejected) and the remaining herbivore gates

**Predator shaping 0.2.** Predator DQN vs expert herbivores, `--pred-rewards '{"shapingK":0.2}'`, trained 60 sim-minutes on seeds 12 and 14 (`P-shaping-*`). A fresh baseline on seed 14 (`P-base-s14`) gives a second seed next to experiment 2's `R-default-preddqn` (seed 12). Frozen evaluation, seeds 21–23 (`F-P-*`, `F-R-default-preddqn`):

| | train seed | kills/min | pred starved/min | pred energy |
|---|---|---|---|---|
| baseline (0.05) | 12 | 1.55 ± 0.20 | 0.13 ± 0.05 | 0.74 |
| baseline (0.05) | 14 | 1.17 ± 0.31 | 0.26 ± 0.08 | 0.67 |
| shaping 0.2 | 12 | 0.28 ± 0.04 | 0.50 ± 0.02 | 0.53 |
| shaping 0.2 | 14 | 0.74 ± 0.06 | 0.25 ± 0.02 | 0.57 |

Gate: 2.30 kills/min (90% of the expert's 2.55), starved ≤ 0.05. Stronger shaping makes hunting worse on both seeds, so `PRED_REWARDS.shapingK` stays 0.05. Why is still open (experiment 11). One candidate: unlike food, prey moves, so the potential changes whether or not the predator does anything useful, and quadrupling the term quadruples that noise. The baseline also varies a lot by seed (1.55 vs 1.17).

**Foraging under scarcity and robustness** (herbivore starved/min, vs expert predators, seeds 21–23):

| herbivore | `scarce` | `abundant` | `crowded` |
|---|---|---|---|
| expert (`refS-*`, `refR-*`) | 0.55 ± 0.04 | 0.06 ± 0.03 | 0.62 ± 0.03 |
| heuristic | 0.64 ± 0.09 | 0.05 ± 0.03 | 0.58 ± 0.04 |
| DQN trained on `default`, s11 (`A-shaping-s11`) | 0.57 ± 0.02 | 0.04 ± 0.04 | 0.53 ± 0.03 |
| DQN trained on `default`, s13 (`A-shaping-s13`) | 0.61 ± 0.05 | 0.08 ± 0.03 | 0.50 ± 0.04 |
| DQN trained on `scarce`, s11 (`S-scarce-s11`) | 0.76 ± 0.07 | | |
| DQN trained on `scarce`, s13 (`S-scarce-s13`) | 0.57 ± 0.05 | | |

The herbivore policy trained on `default` transfers: it passes `scarce` and matches or beats the heuristic on `abundant` and `crowded`. Training on `scarce` itself is no better, and one seed is worse, probably because meals, and so learning signal, are rarer. The heuristic sits inside the expert's spread on all three presets, so these gates only rule out broken policies. Later stages need tests that separate the policies more.

### 2026-12-15: Experiments 6–8: stronger food shaping (kept), heading input and turning time (options only)

Three separate fixes for the target switching found in experiment 3. Each trained on seeds 11 and 13 (herbivore DQN vs expert predators, 60 sim-minutes, `--window 120`), then frozen-evaluated (ε = 0, seeds 21–23, 10 sim-minutes, with `--probe`) against expert and against random predators (runs `F-*`). The experiment 2 models (`R-default-herbdqn`, `R-default-herbdqn-s13`) were re-evaluated in the same way as the baseline.

- **A, stronger shaping:** `--herb-rewards '{"shapingK":0.2}'` (runs `A-shaping-s11`, `-s13`).
- **B, heading input:** `--heading`, a sixth view channel marking the tile in the last move's direction (`B-heading-*`).
- **C, turning costs time:** `--heading --herb-set '{"turnTime":0.1}'`, 0.1 s extra per 45°, so a reversal takes 0.9 s instead of 0.5 s (`C-turn-*`).

Herbivore starved/min:

| | train seed | vs expert predators | vs random predators | mean energy (vs expert) |
|---|---|---|---|---|
| baseline | 11 | 0.26 ± 0.06 | 0.19 ± 0.01 | 0.66 |
| baseline | 13 | 0.38 ± 0.07 | 0.16 ± 0.04 | 0.68 |
| **A** shaping 0.2 | 11 | **0.20 ± 0.03** | **0.08 ± 0.01** | 0.75 |
| **A** shaping 0.2 | 13 | **0.20 ± 0.03** | **0.10 ± 0.03** | 0.74 |
| B heading | 11 | 0.40 ± 0.08 | 0.25 ± 0.06 | 0.66 |
| B heading | 13 | 0.24 ± 0.06 | 0.15 ± 0.03 | 0.71 |
| C turn 0.1 s | 11 | 0.41 ± 0.10 | 0.25 ± 0.03 | 0.65 |
| C turn 0.1 s | 13 | 0.45 ± 0.08 | 0.42 ± 0.06 | 0.69 |

References. Without turning time: expert herbivore 0.22 ± 0.06, heuristic 0.20 ± 0.04 vs expert predators (`ref0-*`); vs random predators, heuristic 0.12 and expert 0.17 (experiment 2). With `turnTime` 0.1: heuristic 0.32 ± 0.04 / 0.09 ± 0.02, expert 0.17 ± 0.04 / 0.15 ± 0.02 vs expert / random predators (`reft*`). Eaten/min barely moved in any run (1.18–1.35).

Rollouts in clean scenes (greedy, 200 scenes with 6 food tiles in view, nothing else): share that reach food within 25 steps, and target switches per scene, at energy 0.4 / 0.75:

| | reached | switches |
|---|---|---|
| baseline s11 | 60 / 30% | 9.2 / 15.3 |
| baseline s13 | 67 / 52% | 7.9 / 10.5 |
| A s11 | 89 / 74% | 2.7 / 6.3 |
| A s13 | 84 / 69% | 4.2 / 7.1 |
| B s11 | 66 / 50% | 8.1 / 10.4 |
| B s13 | 87 / 69% | 3.9 / 7.3 |
| C s11 | 72 / 57% | 6.1 / 9.1 |
| C s13 | 81 / 84% | 5.0 / 4.5 |

Findings:

- **A works, on both seeds.** 0.20 vs expert predators is inside the expert's spread, so the foraging gate passes. Against random predators it now starves less than both the heuristic and the expert. The gap between training seeds also closed (0.26 / 0.38 → 0.20 / 0.20). In clean scenes it commits: switches fell 2–3× and it reaches food far more often. Kept: herbivore `shapingK` is now 0.2.
- In the live simulation the probe's "steps closer to the nearest food when hungry" barely moved (0.51 vs 0.47). The gain shows as higher mean energy (0.75 vs 0.67) and less time spent hungry with food in view (0.37 vs 0.44 of decisions). It stays topped up instead of approaching food better once hungry.
- **B alone does nothing reliable.** Reversals halved (0.20 / 0.13 → 0.10), but one seed got better and one worse, both inside seed noise. In rollouts, too, one seed improved and one didn't.
- **C makes foraging harder and the DQN doesn't adapt.** Against expert predators it loses about as much as the heuristic does under the same rule (seed-matched +0.15 and +0.07, heuristic +0.12), while the expert copes (0.22 → 0.17). Against random predators it gets worse (+0.06 and +0.26) where the heuristic gets slightly better (0.12 → 0.09). Reversals fell to 0.09, but the cost of turning outweighs the benefit of committing.
- With shaping 0.2 the eating transition itself now has a *negative* reward (eat 0.5–1.0 minus the potential given back, 0.2 × 8 = 1.6), because the approach steps already collected it. That is how potential-based shaping telescopes, and learning is fine with it, but reward-per-step plots now dip at each meal.
- B and C stay in the code as off-by-default options (`--heading`, `turnTime`); they cost nothing when off and may matter for evasion later.

### 2026-12-14: Experiment 3 (greedy loops), the food-approach diagnosis and dueling (rejected)

A behaviour probe (`train.mjs --probe`, `scripts/probe.mjs`) now classifies every herbivore decision by what
the creature could see. Frozen evaluation vs `random` predators, seeds 21–23:

| herbivore | starved/min | hungry with food in view: share of decisions | steps closer to it | steps straight back |
|---|---|---|---|---|
| heuristic | 0.12 | 27% | 98% | 4% |
| expert | 0.17 | 22% | 87% | 12% |
| DQN, ε = 0 | 0.27 | 50% | 51% | 18% |
| DQN, ε = 0.05 | 0.30 | | 51% | 16% |

- **The failure is walking to visible food, not searching.** When nothing is in view, DQN herbivores cover more ground
  than the heuristic's random walk (4–5 tiles per 10 moves vs 3.5). But with food in view they step closer only about
  half the time, and spend half their decisions hungry with food in sight.
- **Loops are real but secondary.** Dumped states show 2-cycles between two food tiles at similar distances. Adding
  ε = 0.05 breaks loops but doesn't raise the closer rate, so loops aren't the main cause.
- **The network can represent the skill.** Queried on clean scenes (grass, self, N food tiles), the trained network steps
  closer 92% of the time with one food tile, falling to about 62% with six. The same architecture trained by supervised
  learning on "step toward the nearest food" reaches 98.6% after one pass over 30,000 scenes. Capacity is fine; the RL
  signal is weak. Q-values are about 2–4, while the gap between the best move toward food and the best move away
  is 0.06–0.3, about the size of the TD error.
- **With several food tiles in view, it keeps switching targets.** Greedy rollouts in static clean scenes (grass, self,
  N food tiles, 25 steps), network `R-default-herbdqn-s13`, energy 0.4 / 0.75:

  | food tiles | reaches food | steps closer to *some* food | to the nearest | target switches per scene |
  |---|---|---|---|---|
  | 1 | 99% / 95% | 87% / 77% | same | 0 |
  | 2 | 85% / 65% | 77% / 73% | 55% / 42% | 1.9 / 4.4 |
  | 6 | 67% / 52% | 95% / 93% | 40% / 34% | 7.9 / 10.5 |

  Almost every step heads toward some food, but the target keeps changing, so it often never arrives. Nearby
  food tiles are almost equally good, so the learned values for heading to each are nearly tied, and noise flips
  the choice from step to step. Q-learning can't see the cost of this, because its targets assume a policy that
  commits. It's worse when less hungry, where the gaps are smaller. The other network (`D-…-randpred`) also has
  dead spots: with a single food tile it fails to reach it in 30–48% of scenes.
- **Dueling head: no effect, removed.** Trained on seeds 11 and 13, evaluated as above (runs `U-*`, evaluations `x3-*`):

| herbivore | vs expert predators, starved/min | vs random predators, starved/min | steps closer |
|---|---|---|---|
| plain, seed 11 | 0.26 ± 0.06 | 0.19 ± 0.01 | 46% |
| plain, seed 13 | 0.38 ± 0.07 | 0.16 ± 0.04 | 48% |
| dueling, seed 11 | 0.30 ± 0.06 | 0.29 ± 0.06 | 44% |
| dueling, seed 13 | 0.38 ± 0.14 | 0.28 ± 0.02 | 45% |

  Dueling predator: 1.50 ± 0.15 kills/min vs 1.55 ± 0.20 plain.
- **Training seeds differ a lot.** Two identical plain runs: 0.26 vs 0.38 starved/min against expert predators.
  Single-seed comparisons so far (experiments 1 and 2) are weaker evidence than they looked.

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
