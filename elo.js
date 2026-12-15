const ELO = Object.freeze({
  winMult: 1.2,
  lossDiv: 2,
  posMult: Object.freeze({ 1: 4, 2: 3, 3: 2, 4: 1 }),
  firstWinMult: 0.5,
  allZeroWin: 240,
  lastLossPct: 0.1,
  maxLossPct: 1,
  winFloorPct: 0.15,
  minWinGain: 10,
  maxGainPct: 0.25,
  secondGainShare: 0.75,
});

const rnd = (x) => Math.sign(x) * Math.round(Math.abs(x));
const mean = (list) => (list.length ? list.reduce((s, x) => s + x, 0) / list.length : 0);
const pointsMultOf = (pts) => 1 + pts / 1000;
const predMultOf = (n) => (10 + n) / 10;
const streakMultOf = (n) => (10 + n) / 10;
const strengthOf = (avgOpp, elo) => (avgOpp + elo === 0 ? 1 : Math.min(1, (2 * avgOpp) / (avgOpp + elo)));

function entryOf(stats, pos, perf = 0, imp = 0, pts = 0) {
  return {
    elo: eloOf(stats),
    wins: n0(stats.games_won),
    streak: n0(stats.game_streak),
    lossStreak: n0(stats.game_loss_streak),
    pos, perf, imp, pts,
  };
}

function winnerBase(e, entries, duo, mult, posM, allZero, minGain, gainCap, why) {
  if (allZero) {
    why.push("everyone has 0 Elo", `+${ELO.allZeroWin}`);
    return rnd(ELO.allZeroWin * mult);
  }
  const opps = entries.filter(o => (duo ? o.pos !== 1 : o !== e));
  if (!opps.length) return minGain;

  const sum = opps.reduce((s, o) => s + o.elo, 0);
  const avgOpp = sum / opps.length;
  const diff = Math.max(sum - e.elo, 0);
  const half = rnd(diff / opps.length);
  const rel = strengthOf(avgOpp, e.elo);
  const floorPart = avgOpp * ELO.winFloorPct * rel;
  const diffPart = half * rel;
  const usedFloor = floorPart > diffPart;

  let base = rnd(Math.max(diffPart, floorPart) * mult * posM);
  why.push(`opponents ${sum} - you ${e.elo} = ${diff} ÷ ${opps.length} = ${half}`);
  if (usedFloor) why.push(`winner floor ${rnd(floorPart)} (${ELO.winFloorPct * 100}% of opponents' avg ${rnd(avgOpp)}, ×${rel.toFixed(2)} strength)`);
  if (posM !== 1) why.push(`×${posM} (position)`);
  if (!usedFloor && rel !== 1 && base !== 0) why.push(`×${rel.toFixed(2)} (opponent strength)`);

  if (base < minGain) {
    base = minGain;
    why.push(`minimum win gain ${minGain}`);
  }
  const cap = Math.max(gainCap, minGain);
  if (base > cap) {
    base = cap;
    why.push(`capped at ${ELO.maxGainPct * 100}% of the highest Elo in the game (${cap})`);
  }
  return base;
}

function loserBase(e, entries, duo, mult, posM, allZero, last, gainCap, why) {
  const above = duo ? entries.filter(o => o.pos === 1) : entries.filter(o => o.pos < e.pos);
  const lower = above.filter(o => o.elo < e.elo);
  const sum = lower.reduce((s, o) => s + (e.elo - o.elo), 0);

  let loss = rnd((sum / ELO.lossDiv) * mult * posM);
  why.push(lower.length
    ? `${lower.map(o => e.elo + "-" + o.elo).join(" + ")} = ${sum} · ÷${ELO.lossDiv}`
    : "no lower-Elo opponent above you");
  if (posM !== 1) why.push(`×${posM} (position)`);

  if (last && !allZero && e.elo > 0) {
    const minLoss = Math.max(1, rnd(e.elo * ELO.lastLossPct * mult));
    if (loss < minLoss) {
      loss = minLoss;
      why.push(`last place loses at least ${ELO.lastLossPct * 100}% of your Elo (${minLoss})`);
    }
  }
  const lossCap = rnd(e.elo * ELO.maxLossPct);
  if (loss > lossCap) {
    loss = lossCap;
    why.push(ELO.maxLossPct === 1 ? `base loss capped at your Elo (${lossCap})` : `base loss capped at ${ELO.maxLossPct * 100}% of your Elo (${lossCap})`);
  }

  let gain = 0;
  if (!duo && !last) {
    if (e.wins > 0) {
      const below = entries.filter(o => o.pos > e.pos);
      const avgBelow = mean(below.map(o => o.elo));
      const rel = strengthOf(avgBelow, e.elo);
      gain = rnd(Math.max(avgBelow - e.elo, 0) * ELO.winMult * mult * posM * rel);
      if (gain) why.push(`gain ${gain} (players below you avg ${rnd(avgBelow)}, ×${rel.toFixed(2)} opponent strength)`);
    } else {
      why.push("no gain until your first win");
    }
  }

  let base = gain - loss;
  if (!allZero && base > gainCap) {
    base = gainCap;
    why.push(`capped at ${ELO.maxGainPct * 100}% of the highest Elo in the game (${gainCap})`);
  }
  return base;
}

function finishPlayer(e, entries, duo, mult, base, why, won, last, allZero) {
  const gaining = base > 0;
  const losing = base < 0;
  let total = base;

  if (won && gaining && !allZero) {
    total *= ELO.winMult;
    why.push(`×${ELO.winMult}`);
  }

  const perfM = predMultOf(e.perf || 0);
  const impM = predMultOf(e.imp || 0);
  if (gaining) total = (total * perfM) / impM;
  else if (losing) total = (total / perfM) * impM;
  if (base !== 0 && (perfM !== 1 || impM !== 1))
    why.push(gaining ? `×${perfM}÷${impM} (predictions)` : `÷${perfM}×${impM} (predictions)`);

  const streakCount = Math.max(0, e.streak || 0, e.lossStreak || 0);
  const streakM = gaining ? streakMultOf(streakCount) : 1;
  if (streakM !== 1) why.push(`×${streakM} (${(e.streak || 0) >= (e.lossStreak || 0) ? "win streak" : "loss streak"})`);

  const ptsM = pointsMultOf(e.pts || 0);
  if (base !== 0 && ptsM !== 1) why.push(`${losing ? "÷" : "×"}${ptsM.toFixed(3)} (points)`);

  let change = rnd(losing ? (total * streakM) / ptsM : total * streakM * ptsM);

  if (won && !allZero && change < 1) {
    change = 1;
    why.push("a win always gives at least 1");
  }
  if (last && !allZero && e.elo > 0 && change > -1) {
    change = -1;
    why.push("last place always loses at least 1");
  }

  if (won && e.wins === 0 && !allZero) {
    const opps = entries.filter(o => (duo ? o.pos !== 1 : o !== e));
    if (opps.length) {
      const avg = mean(opps.map(o => o.elo));
      const high = Math.max(...opps.map(o => o.elo));
      const bonus = rnd(((avg + high) / 2) * ELO.firstWinMult * mult);
      change += bonus;
      why.push(`+${bonus} first win (avg ${rnd(avg)}, highest ${high})`);
    }
  }

  if (change < 0) change = -Math.min(-change, e.elo);
  return change || 0;
}

function eloChanges(entries, mode, mult = 1) {
  const duo = mode === "duo";
  const highest = Math.max(...entries.map(e => e.elo));
  const allZero = highest === 0;
  const lastPos = Math.max(...entries.map(e => e.pos));
  const minGain = Math.max(1, rnd(ELO.minWinGain * mult));
  const gainCap = rnd(highest * ELO.maxGainPct * mult);

  const plans = entries.map(e => {
    const won = e.pos === 1;
    const last = !won && e.pos === lastPos;
    const posM = duo ? 1 : ELO.posMult[e.pos] || 1;
    const why = [];
    const base = won
      ? winnerBase(e, entries, duo, mult, posM, allZero, minGain, gainCap, why)
      : loserBase(e, entries, duo, mult, posM, allZero, last, gainCap, why);
    return { e, won, last, base, why };
  });

  if (!duo) {
    const first = plans.find(x => x.e.pos === 1);
    const second = plans.find(x => x.e.pos === 2);
    if (first && second && !allZero) {
      const cap = rnd(first.base * ELO.winMult * ELO.secondGainShare);
      if (second.base > cap) {
        second.base = cap;
        second.why.push(`capped at ${ELO.secondGainShare * 100}% of 1st place's gain (${cap})`);
      }
    }
  }

  return plans.map(x => ({
    change: finishPlayer(x.e, entries, duo, mult, x.base, x.why, x.won, x.last, allZero),
    why: x.why.join(" · "),
  }));
}
