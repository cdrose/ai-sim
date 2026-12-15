// Herbivore behaviour probe for scripts/train.mjs --probe. Classifies every
// herbivore decision by what the creature could see, so foraging failures can
// be told apart: not heading for visible food, or searching badly when none is
// in view. Works for every policy, so DQN can be compared with the baselines.

import { DIR_OFFSETS, cheb } from '../src/creatures/Creature.js';

const HISTORY = 10; // decisions of position history kept per creature

export function attachHerbProbe(Herbivore) {
  const history = new WeakMap(); // creature → recent [x, y] tiles, oldest first
  let s;
  const reset = () => {
    s = {
      decisions: 0, oob: 0, reversals: 0, hungryFoodReversals: 0,
      hungryFood: 0, hungryFoodCloser: 0, hungryFoodFarther: 0,
      hungryNoFood: 0, hungryNoFoodRevisit: 0, hungryNoFoodDisp: 0, hungryNoFoodDispN: 0,
      sated: 0, satedFoodVisible: 0,
      byCase: {}, // hungry with food in view, split by energy and company: [decisions, closer]
    };
  };
  reset();

  const original = Herbivore.prototype.commitDecision;
  Herbivore.prototype.commitDecision = function (action) {
    if (this.alive && this._pendingState !== null && action >= 0 && action < 8) {
      const [dx, dy] = DIR_OFFSETS[action];
      const inBounds = this._inBounds(dx, dy);
      const mx = inBounds ? dx : 0, my = inBounds ? dy : 0;
      const tx = this.tileX + mx, ty = this.tileY + my;
      const { foods, herbs } = this._scanView(6);
      const hist = history.get(this) ?? [];
      s.decisions++;
      if (!inBounds) s.oob++;
      // Stepping straight back onto the tile it just left: the signature of a 2-cycle.
      const back = hist.length > 0 && (mx || my) && hist.at(-1)[0] === tx && hist.at(-1)[1] === ty;
      if (back) s.reversals++;

      if (this.hungry && foods.length) {
        const before = Math.min(...foods.map(f => cheb(f.dx, f.dy)));
        const after = Math.min(...foods.map(f => cheb(f.dx - mx, f.dy - my)));
        s.hungryFood++;
        if (back) s.hungryFoodReversals++;
        if (after < before) s.hungryFoodCloser++;
        if (after > before) s.hungryFoodFarther++;
        const e = this.energy / this.maxEnergy;
        const key = `${e < 0.5 ? 'e<.5' : e < 0.7 ? 'e<.7' : 'e<.85'} ${herbs.length ? 'herbs' : 'alone'}`;
        const c = (s.byCase[key] ??= [0, 0]);
        c[0]++; if (after < before) c[1]++;
      } else if (this.hungry) {
        s.hungryNoFood++;
        if (hist.slice(-8).some(([x, y]) => x === tx && y === ty)) s.hungryNoFoodRevisit++;
        if (hist.length === HISTORY) {
          s.hungryNoFoodDisp += cheb(tx - hist[0][0], ty - hist[0][1]);
          s.hungryNoFoodDispN++;
        }
      } else {
        s.sated++;
        if (foods.length) s.satedFoodVisible++;
      }

      hist.push([this.tileX, this.tileY]);
      if (hist.length > HISTORY) hist.shift();
      history.set(this, hist);
    }
    return original.call(this, action);
  };

  const r = (a, b) => (b ? a / b : null);
  return {
    reset,
    summary: () => ({
      decisions: s.decisions,
      oobRate: r(s.oob, s.decisions),
      reversalRate: r(s.reversals, s.decisions),
      hungryFoodReversals: r(s.hungryFoodReversals, s.hungryFood),
      hungryFoodShare: r(s.hungryFood, s.decisions),
      hungryFoodCloser: r(s.hungryFoodCloser, s.hungryFood),
      hungryFoodFarther: r(s.hungryFoodFarther, s.hungryFood),
      hungryNoFoodShare: r(s.hungryNoFood, s.decisions),
      hungryNoFoodRevisit: r(s.hungryNoFoodRevisit, s.hungryNoFood),
      hungryNoFoodDisp10: r(s.hungryNoFoodDisp, s.hungryNoFoodDispN),
      satedShare: r(s.sated, s.decisions),
      satedFoodVisible: r(s.satedFoodVisible, s.sated),
      byCase: Object.fromEntries(Object.entries(s.byCase).sort()
        .map(([k, [n, c]]) => [k, { share: r(n, s.hungryFood), closer: r(c, n) }])),
    }),
  };
}
