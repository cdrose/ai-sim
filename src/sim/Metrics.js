// Behavioural performance metrics, accumulated over a window of simulated time.
// Rates are per creature-minute of life, so they don't depend on population size
// or on how long the window is: "eats per minute" means how often an average
// living herbivore eats.

const emptySpecies = () => ({
  aliveSec: 0,       // Σ creatures × seconds alive
  energySec: 0,      // Σ energy fraction × seconds
  eats: 0,
  kills: 0,
  deaths: 0,
  deathsByCause: {},
  lifespanSum: 0,    // Σ age at death (sim seconds)
});

const KEY = { herbivore: 'herb', predator: 'pred' };

export class Metrics {
  constructor() { this.reset(); }

  reset() {
    this.time = 0;
    this.herb = emptySpecies();
    this.pred = emptySpecies();
  }

  onEvent(type, creature, data = {}) {
    const sp = this[KEY[creature.type]];
    if (!sp) return;
    if (type === 'eat') sp.eats++;
    else if (type === 'kill') sp.kills++;
    else if (type === 'death') {
      sp.deaths++;
      sp.deathsByCause[data.cause] = (sp.deathsByCause[data.cause] || 0) + 1;
      sp.lifespanSum += creature.age;
    }
  }

  accumulate(creatures, dt) {
    this.time += dt;
    for (const c of creatures) {
      if (!c.alive) continue;
      const sp = this[KEY[c.type]];
      if (!sp) continue;
      sp.aliveSec += dt;
      sp.energySec += dt * (c.energy / c.maxEnergy);
    }
  }

  static _summarise(sp, time) {
    const perMin = (n) => (sp.aliveSec > 0 ? (n / sp.aliveSec) * 60 : 0);
    return {
      population: time > 0 ? sp.aliveSec / time : 0,
      meanEnergy: sp.aliveSec > 0 ? sp.energySec / sp.aliveSec : 0,
      eatsPerMin: perMin(sp.eats),
      killsPerMin: perMin(sp.kills),
      deathsPerMin: perMin(sp.deaths),
      starvedPerMin: perMin(sp.deathsByCause.starved || 0),
      eatenPerMin: perMin(sp.deathsByCause.eaten || 0),
      meanLifespan: sp.deaths > 0 ? sp.lifespanSum / sp.deaths : null,
      counts: { eats: sp.eats, kills: sp.kills, deaths: sp.deaths, ...sp.deathsByCause },
    };
  }

  summary() {
    return {
      simTime: this.time,
      herb: Metrics._summarise(this.herb, this.time),
      pred: Metrics._summarise(this.pred, this.time),
    };
  }
}
