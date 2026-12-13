/* ---------- Elo numbers you may want to tweak ---------- */
const POS_BASE = { 1: 10, 2: 20, 3: 10, 4: 20 };
const ZERO_MULT = { 1: 31, 2: 8, 3: 8, 4: 2 };

/* Duos: base Elo for the winning team (+) and the losing team (-) */
const DUO_BASE_WIN = 20;
const DUO_BASE_LOSS = 20;

/* Predictions: n predictions => x(1 + n/10). */
const predMultOf = (n) => (10 + n) / 10;

/* Dynamic opponent multiplier: average opponent Elo / 1000 */
const opponentScaleOf = (ratings) =>
  ratings.length
    ? (ratings.reduce((sum, elo) => sum + elo, 0) / ratings.length) / 1000
    : 0;

/* Rank decay */
const RANK_DECAY = 0.025;
const RANK_MIN_MULT = 0.25;

const rankIndexOf = (elo) =>
  Math.min(Math.floor(Math.max(elo, 0) / 100), 29);

let eloMode = null;

const viewOf = (p) => forMode(p, eloMode);
const netOf = (p) =>
  n0(viewOf(p).gross_elo_earned) - n0(viewOf(p).gross_elo_lost);
const sgn = (x) => (x > 0 ? "+" : "") + x;

const pointsMultOf = (pts) => 1 + pts / 1000;

/* Solos points-gap multiplier.
   Compare your points with the average points of everyone who finished BELOW you.
   Gap = |your points - that average|, multiplier = 1 + gap / 100.
   Example: 1st 90, others 60/40/20 -> avg 40 -> gap 50 -> x1.50.
   Only 1st and 2nd place get it. 3rd and 4th place always get x1. */
function pointsGapMultOf(entries, me) {
  if (me.pos !== 1 && me.pos !== 2) return 1;   // only 1st and 2nd get this multiplier
  const below = entries.filter(o => o.pos > me.pos);
  if (!below.length) return 1;
  const avg = below.reduce((s, o) => s + o.pts, 0) / below.length;
  return 1 + Math.abs(me.pts - avg) / 100;
}

/* ---------- Opening ---------- */
function openElo() {
  $("eloBoard").classList.add("hidden");
  $("eloBoard").innerHTML = "";
  eloMode = null;
  $("modeSolo").classList.remove("on");
  $("modeDuo").classList.remove("on");
  $("eloMsg").textContent = "Choose a gamemode.";
  $("eloError").textContent = "";
  $("eloSave").disabled = true;
  $("eloModal").classList.remove("hidden");
}

$("eloCancel").onclick = () =>
  $("eloModal").classList.add("hidden");

function pickEloMode(m) {
  const changed = eloMode !== m;
  eloMode = m;

  $("modeSolo").classList.toggle("on", m === "solo");
  $("modeDuo").classList.toggle("on", m === "duo");

  if (changed || $("eloBoard").classList.contains("hidden"))
    buildEloBoard();
  else
    recalcElo();
}

$("modeSolo").onclick = () => pickEloMode("solo");
$("modeDuo").onclick = () => pickEloMode("duo");

/* ---------- Player slots ---------- */
function makeSlot(i, duo) {
  const s = document.createElement("div");
  s.className = "slot";

  s.innerHTML = `
    <div class="field">
      <label>ID</label>
      <input id="e${i}_id" placeholder="Type an ID" autocomplete="off">
    </div>
    <div class="sh" id="e${i}_head"></div>
    <div class="field">
      <label>Perfect Predictions</label>
      <input id="e${i}_perf" placeholder="0" inputmode="numeric" autocomplete="off">
    </div>
    <div class="field">
      <label>Imperfect Predictions</label>
      <input id="e${i}_imp" placeholder="0" inputmode="numeric" autocomplete="off">
    </div>
    ${duo ? "" : `
      <div class="field">
        <label>Points</label>
        <input id="e${i}_pts" placeholder="0" inputmode="numeric" autocomplete="off">
      </div>
      <div class="field">
        <label>Position</label>
        <select id="e${i}_pos">
          <option value="">Choose</option>
          <option value="1">1</option>
          <option value="2">2</option>
          <option value="3">3</option>
          <option value="4">4</option>
        </select>
      </div>
    `}
    <div class="calc">
      <small>Calculated Elo</small>
      <span id="e${i}_calc">—</span>
      <small id="e${i}_why"></small>
    </div>
  `;

  s.querySelectorAll("input,select").forEach(el => {
    el.addEventListener("input", recalcElo);
    el.addEventListener("change", recalcElo);
  });

  return s;
}

/* ---------- Duos teams ---------- */
function makeTeam(t) {
  const wrap = document.createElement("div");
  wrap.className = "team " + (t === 0 ? "won" : "lost");

  const title = document.createElement("div");
  title.className = "team-title";
  title.textContent =
    t === 0 ? "Position 1 · Won" : "Position 2 · Lost";

  wrap.append(title);

  const slots = document.createElement("div");
  slots.className = "slots";
  slots.append(
    makeSlot(t * 2, true),
    makeSlot(t * 2 + 1, true)
  );

  wrap.append(slots);

  const pts = document.createElement("div");
  pts.className = "field team-pts";
  pts.innerHTML = `
    <label>Points (both players get this)</label>
    <input id="t${t}_pts" placeholder="0" inputmode="numeric" autocomplete="off">
  `;

  pts.querySelector("input").addEventListener("input", recalcElo);
  wrap.append(pts);

  return wrap;
}

/* ---------- Build board ---------- */
function buildEloBoard() {
  const box = $("eloBoard");
  box.innerHTML = "";

  if (eloMode === "duo") {
    const teams = document.createElement("div");
    teams.className = "teams";
    teams.append(makeTeam(0), makeTeam(1));
    box.append(teams);
  } else {
    const slots = document.createElement("div");
    slots.className = "slots";

    for (let i = 0; i < 4; i++)
      slots.append(makeSlot(i, false));

    box.append(slots);
  }

  const m = document.createElement("div");
  m.className = "mult-row";
  m.innerHTML = `
    <label>Elo Multiplier</label>
    <input id="e_mult" placeholder="e.g. 2 (optional)" autocomplete="off">
  `;

  m.querySelector("input").addEventListener("input", recalcElo);
  box.append(m);

  box.classList.remove("hidden");
  recalcElo();
}

/* ---------- Player information ---------- */
function renderSlotHead(i, id, p) {
  const h = $(`e${i}_head`);
  h.innerHTML = "";

  if (id === "") return;

  if (!p) {
    const t = document.createElement("div");
    t.className = "su bad";
    t.textContent = "No player with that ID";
    h.append(t);
    return;
  }

  const info = document.createElement("div");

  const nm = document.createElement("div");
  nm.className = "sn";
  nm.textContent = p.display_name;

  const us = document.createElement("div");
  us.className = "su";
  us.textContent = tagFor(p);

  const el = document.createElement("div");
  el.className = "su";
  el.textContent = "Current Elo: " + fmt(Math.max(netOf(p), 0));

  info.append(nm, us, el);
  h.append(makeAvatar(p), info);
}

/* ---------- Elo calculation ---------- */
let eloResult = null;

function recalcElo() {
  if (eloMode === "duo") return recalcDuo();

  const rows = [];

  for (let i = 0; i < 4; i++) {
    const id = $(`e${i}_id`).value.trim();
    const p = id === "" ? null : players.find(x => x.id === id);

    renderSlotHead(i, id, p);

    rows.push({
      i,
      id,
      p,
      perfV: $(`e${i}_perf`).value.trim(),
      impV: $(`e${i}_imp`).value.trim(),
      ptsV: $(`e${i}_pts`).value.trim(),
      posV: $(`e${i}_pos`).value
    });
  }

  const multV = $("e_mult").value.trim();
  const mult = multV === "" ? 1 : parseFloat(multV);
  const filled = rows.filter(r => r.id !== "");

  let problem = "";

  if (!(multV === "" || (/^\d+(\.\d+)?$/.test(multV) && mult > 0)))
    problem = "Elo Multiplier must be a number above 0.";
  else if (filled.length < 2)
    problem = "Fill in at least 2 players.";
  else if (filled.some(r => !r.p))
    problem = "One of the IDs doesn't match a player.";
  else if (new Set(filled.map(r => r.id)).size !== filled.length)
    problem = "Each player can only be used once.";
  else if (filled.some(r =>
    !/^\d{0,9}$/.test(r.perfV) ||
    !/^\d{0,9}$/.test(r.impV)))
    problem = "Perfect and Imperfect Predictions must be plain numbers.";
  else if (filled.some(r => !/^\d{0,9}$/.test(r.ptsV)))
    problem = "Points must be a plain number (like 90).";
  else if (filled.some(r => r.posV === ""))
    problem = "Choose a position for every player.";
  else if (new Set(filled.map(r => r.posV)).size !== filled.length)
    problem = "Each player can only be used once.";

  for (const r of rows) {
    $(`e${r.i}_calc`).textContent = "—";
    $(`e${r.i}_why`).textContent = "";
  }

  eloResult = null;
  $("eloError").textContent = "";

  if (problem) {
    $("eloMsg").textContent = problem;
    $("eloSave").disabled = true;
    return;
  }

  for (const r of filled) {
    r.elo = Math.max(netOf(r.p), 0);
    r.pos = Number(r.posV);
  }

  const gapList = filled.map(r => ({ id: r.id, pos: r.pos, pts: r.ptsV === "" ? 0 : parseInt(r.ptsV, 10) }));

  for (const r of filled) {
    const others = filled.filter(o => o !== r);

    const perf = r.perfV === "" ? 0 : parseInt(r.perfV, 10);
    const imp = r.impV === "" ? 0 : parseInt(r.impV, 10);
    const pts = r.ptsV === "" ? 0 : parseInt(r.ptsV, 10);

    const base = POS_BASE[r.pos];

    /*
      SOLOS FORMULA

      1. Find the highest-rated opponent.
      2. int_1 = highest opponent Elo - your Elo (absolute gap).
      3. anchor = (highest opponent + your Elo + int_1) / 3.
      4. Average the other opponents.
      5. If your Elo is higher than ALL those opponents, subtract
         their average. Otherwise, add their average.
      6. Multiply by their average / 1000.

      Example: remaining opponents 234 and 456:
      average = (234 + 456) / 2 = 345
      multiplier = 345 / 1000 = 0.345
    */

    const sortedOpponents = [...others].sort(
      (a, b) => b.elo - a.elo
    );

    const highest = sortedOpponents[0]?.elo ?? r.elo;
    const int_1 = Math.abs(highest - r.elo);
    const anchor = (highest + r.elo + int_1) / 3;

    const remaining = sortedOpponents.slice(1);

    const remainingAverage = remaining.length
      ? remaining.reduce((sum, o) => sum + o.elo, 0) / remaining.length
      : 0;

    const playerAboveRemaining =
      remaining.length > 0 &&
      remaining.every(o => r.elo > o.elo);

    const opponentValue = playerAboveRemaining
      ? anchor - remainingAverage
      : anchor + remainingAverage;

    const opponentMultiplier = opponentScaleOf(
      remaining.map(o => o.elo)
    );

    const outcomeSign = r.pos === 1 ? 1 : -1;

    const opponentAdjustment =
      outcomeSign * opponentValue * opponentMultiplier;

    let total = base + opponentAdjustment;

    /*
      Starter multiplier applies ONLY while games won is exactly 0.
      Any previous win means no starter multiplier.
    */
    const stats = viewOf(r.p);
    const gamesPlayed =
      n0(stats.games_won) + n0(stats.games_lost);

    const zeroUsed =
      n0(stats.games_won) === 0 ? ZERO_MULT[r.pos] : null;

    if (zeroUsed !== null)
      total *= zeroUsed;

    /* Predictions */
    const perfM = predMultOf(perf);
    const impM = predMultOf(imp);

    const gaining = total > 0;
    const losing = total < 0;

    if (gaining)
      total = total * perfM / impM;
    else if (losing)
      total = total / perfM * impM;

    /* Streak multiplier: only boosts gains. Win streak or (pity) loss streak, +0.1 per game */
    const winStreak = Math.max(0, n0(viewOf(r.p).game_streak));
    const lossStreak = Math.max(0, n0(viewOf(r.p).game_loss_streak));
    const streakCount = Math.max(winStreak, lossStreak);
    const streakMult = gaining ? (10 + streakCount) / 10 : 1;
    const streakWhy = winStreak >= lossStreak ? "win streak" : "loss streak";

    /* Points multiplier */
    const ptsMult = pointsMultOf(pts);

    /* Rank decay */
    const rankIdx = rankIndexOf(r.elo);

    const rankMult = total > 0
      ? Math.max(
          RANK_MIN_MULT,
          1 - rankIdx * RANK_DECAY
        )
      : 1;

    total *=
      streakMult *
      ptsMult *
      rankMult *
      mult;

    /* Points gap: multiplies gains, divides losses (so losses get smaller, not bigger) */
    const gapMult = pointsGapMultOf(gapList, gapList.find(g => g.id === r.id));
    const gapGain = total > 0;
    if (gapMult !== 1) total = total > 0 ? total * gapMult : total < 0 ? total / gapMult : total;

    let change = Math.round(total) || 0;

    if (change < 0)
      change = -Math.min(-change, r.elo);

    r.change = change;

    $(`e${r.i}_calc`).textContent =
      change > 0
        ? "+" + change
        : change === 0
          ? "+0"
          : String(change);

    $(`e${r.i}_why`).textContent =
      `base ${sgn(base)} · opponent formula ${sgn(Math.round(opponentAdjustment))} (×${opponentMultiplier.toFixed(3)})` +
      (perf > 0 && (gaining || losing)
        ? ` · ${gaining ? "×" : "÷"}${perfM.toFixed(1)} (perfect)`
        : "") +
      (imp > 0 && (gaining || losing)
        ? ` · ${gaining ? "÷" : "×"}${impM.toFixed(1)} (imperfect)`
        : "") +
      (rankMult !== 1
        ? ` · ×${rankMult.toFixed(2)} (rank)`
        : "") +
      (zeroUsed !== null
        ? ` · ×${zeroUsed} (0 wins)`
        : "") +
      (streakMult !== 1
        ? ` · ×${streakMult.toFixed(1)} (${streakWhy})`
        : "") +
      (pts > 0
        ? ` · ×${ptsMult.toFixed(3)} (points)`
        : "") +
      (gapMult !== 1
        ? ` · ${gapGain ? "×" : "÷"}${gapMult.toFixed(2)} (points gap)`
        : "") +
      (mult !== 1
        ? ` · ×${mult} (manual)`
        : "");
  }

  eloResult = filled.map(r => ({
    id: r.id,
    position: r.pos,
    perfect: r.perfV === "" ? 0 : parseInt(r.perfV, 10),
    imperfect: r.impV === "" ? 0 : parseInt(r.impV, 10),
    points: r.ptsV === "" ? 0 : parseInt(r.ptsV, 10),
    change: r.change
  }));

  $("eloMsg").textContent =
    "Check the Calculated Elo of each player, then press Save.";

  $("eloSave").disabled = false;
}

/* ---------- Duos calculation ---------- */
function recalcDuo() {
  const rows = [];

  for (let i = 0; i < 4; i++) {
    const id = $(`e${i}_id`).value.trim();
    const p = id === "" ? null : players.find(x => x.id === id);

    renderSlotHead(i, id, p);

    const team = i < 2 ? 0 : 1;

    rows.push({
      i,
      team,
      pos: team === 0 ? 1 : 2,
      id,
      p,
      perfV: $(`e${i}_perf`).value.trim(),
      impV: $(`e${i}_imp`).value.trim(),
      ptsV: $(`t${team}_pts`).value.trim()
    });
  }

  const multV = $("e_mult").value.trim();
  const mult = multV === "" ? 1 : parseFloat(multV);

  let problem = "";

  if (!(multV === "" || (/^\d+(\.\d+)?$/.test(multV) && mult > 0)))
    problem = "Elo Multiplier must be a number above 0.";
  else if (rows.some(r => r.id === ""))
    problem = "Fill in both players of each team.";
  else if (rows.some(r => !r.p))
    problem = "One of the IDs doesn't match a player.";
  else if (new Set(rows.map(r => r.id)).size !== rows.length)
    problem = "Each player can only be used once.";
  else if (rows.some(r =>
    !/^\d{0,9}$/.test(r.perfV) ||
    !/^\d{0,9}$/.test(r.impV)))
    problem = "Perfect and Imperfect Predictions must be plain numbers.";
  else if (rows.some(r => !/^\d{0,9}$/.test(r.ptsV)))
    problem = "Points must be a plain number (like 90).";

  for (const r of rows) {
    $(`e${r.i}_calc`).textContent = "—";
    $(`e${r.i}_why`).textContent = "";
  }

  eloResult = null;
  $("eloError").textContent = "";

  if (problem) {
    $("eloMsg").textContent = problem;
    $("eloSave").disabled = true;
    return;
  }

  for (const r of rows)
    r.elo = Math.max(netOf(r.p), 0);

  const avg = (t) => {
    const m = rows.filter(r => r.team === t);
    return m.reduce((s, r) => s + r.elo, 0) / m.length;
  };

  const teamAvg = [avg(0), avg(1)];

  for (const r of rows) {
    const won = r.team === 0;
    const A = teamAvg[r.team];
    const B = teamAvg[1 - r.team];

    const perf = r.perfV === "" ? 0 : parseInt(r.perfV, 10);
    const imp = r.impV === "" ? 0 : parseInt(r.impV, 10);
    const pts = r.ptsV === "" ? 0 : parseInt(r.ptsV, 10);

    const base = won ? DUO_BASE_WIN : -DUO_BASE_LOSS;

    /*
      DUOS FORMULA

      1. Get the two opposing players' Elo ratings.
      2. Start with the higher opponent Elo.
      3. If your Elo is higher than the lower opponent, subtract it.
         Otherwise, add it.
      4. Divide that result by 2.
      5. Multiply by the average of the two opponent Elos / 1000.
    */

    const opposingPlayers = rows.filter(
      o => o.team !== r.team
    );

    const opposingRatings = opposingPlayers
      .map(o => o.elo)
      .sort((a, b) => b - a);

    const highOpponent = opposingRatings[0] ?? 0;
    const lowOpponent = opposingRatings[1] ?? 0;

    const duoValue =
      (highOpponent + (r.elo > lowOpponent
        ? -lowOpponent
        : lowOpponent)) / 2;

    const opponentMultiplier =
      opponentScaleOf(opposingRatings);

    const opponentAdjustment =
      (won ? 1 : -1) *
      duoValue *
      opponentMultiplier;

    let total = base + opponentAdjustment;

    /* Winners cannot lose Elo; losers cannot gain Elo. */
    total = won
      ? Math.max(total, 0)
      : Math.min(total, 0);

    /* Starter multiplier only while games won is exactly 0. */
    const stats = viewOf(r.p);
    const gamesPlayed =
      n0(stats.games_won) + n0(stats.games_lost);

    const zeroUsed =
      n0(stats.games_won) === 0 ? ZERO_MULT[r.pos] : null;

    if (zeroUsed !== null)
      total *= zeroUsed;

    /* Predictions */
    const perfM = predMultOf(perf);
    const impM = predMultOf(imp);

    const gaining = total > 0;
    const losing = total < 0;

    if (gaining)
      total = total * perfM / impM;
    else if (losing)
      total = total / perfM * impM;

    /* Streak multiplier: only boosts gains. Win streak or (pity) loss streak, +0.1 per game */
    const winStreak = Math.max(0, n0(viewOf(r.p).game_streak));
    const lossStreak = Math.max(0, n0(viewOf(r.p).game_loss_streak));
    const streakCount = Math.max(winStreak, lossStreak);
    const streakMult = gaining ? (10 + streakCount) / 10 : 1;
    const streakWhy = winStreak >= lossStreak ? "win streak" : "loss streak";

    /* Points multiplier */
    const ptsMult = pointsMultOf(pts);

    /* Rank decay */
    const rankIdx = rankIndexOf(r.elo);

    const rankMult = total > 0
      ? Math.max(
          RANK_MIN_MULT,
          1 - rankIdx * RANK_DECAY
        )
      : 1;

    total *=
      streakMult *
      ptsMult *
      rankMult *
      mult;

    let change = Math.round(total) || 0;

    if (change < 0)
      change = -Math.min(-change, r.elo);

    r.change = change;

    $(`e${r.i}_calc`).textContent =
      change > 0
        ? "+" + change
        : change === 0
          ? "+0"
          : String(change);

    $(`e${r.i}_why`).textContent =
      `team ${Math.round(A)} vs ${Math.round(B)} · base ${sgn(base)} · opponent formula ${sgn(Math.round(opponentAdjustment))} (×${opponentMultiplier.toFixed(3)})` +
      (perf > 0 && (gaining || losing)
        ? ` · ${gaining ? "×" : "÷"}${perfM.toFixed(1)} (perfect)`
        : "") +
      (imp > 0 && (gaining || losing)
        ? ` · ${gaining ? "÷" : "×"}${impM.toFixed(1)} (imperfect)`
        : "") +
      (rankMult !== 1
        ? ` · ×${rankMult.toFixed(2)} (rank)`
        : "") +
      (zeroUsed !== null
        ? ` · ×${zeroUsed} (0 wins)`
        : "") +
      (streakMult !== 1
        ? ` · ×${streakMult.toFixed(1)} (${streakWhy})`
        : "") +
      (pts > 0
        ? ` · ×${ptsMult.toFixed(3)} (points)`
        : "") +
      (mult !== 1
        ? ` · ×${mult} (manual)`
        : "");
  }

  eloResult = rows.map(r => ({
    id: r.id,
    position: r.pos,
    perfect: r.perfV === "" ? 0 : parseInt(r.perfV, 10),
    imperfect: r.impV === "" ? 0 : parseInt(r.impV, 10),
    points: r.ptsV === "" ? 0 : parseInt(r.ptsV, 10),
    change: r.change
  }));

  $("eloMsg").textContent =
    "Check the Calculated Elo of each player, then press Save.";

  $("eloSave").disabled = false;
}

/* ---------- Save ---------- */
$("eloSave").onclick = async () => {
  if (!eloResult) return;

  $("eloSave").disabled = true;

  const ghIds = eloResult.map(r => r.id);
  const ghBefore = ghSnapshot(ghIds, eloMode);
  const ghGame = ghNewId();
  const ghMultV = $("e_mult") ? parseFloat($("e_mult").value.trim()) : 1;
  const ghMeta = {};
  for (const r of eloResult)
    ghMeta[r.id] = { position: r.position, perfect: r.perfect, imperfect: r.imperfect, points: r.points, mult: ghMultV > 0 ? ghMultV : 1 };

  const { error } = await db.rpc(
    eloMode === "duo"
      ? "apply_elo_game_duo"
      : "apply_elo_game",
    {
      p_password: adminPassword,
      p_data: eloResult
    }
  );

  if (error) {
    $("eloError").textContent = "Save failed: " + error.message;
    $("eloSave").disabled = false;
    return;
  }

  $("eloModal").classList.add("hidden");
  await loadPlayers();

  const lossRows = [];
  for (const id of ghIds) {
    const p = players.find(x => x.id === id);
    const b = ghBefore[id];
    if (!p || !b) continue;
    const lost = n0(forMode(p, eloMode).games_lost) > n0(b.games_lost);
    const cur = lost ? n0(b.game_loss_streak) + 1 : 0;
    lossRows.push({ player_id: id, mode: eloMode, game_loss_streak: cur, game_best_loss_streak: Math.max(n0(b.game_best_loss_streak), cur) });
  }
  const ls = await db.rpc("set_loss_streaks", { p_password: adminPassword, p_rows: lossRows });
  if (ls.error) alert("Game saved, but the loss streaks could not be saved: " + ls.error.message);
  await loadPlayers();

  await logHistory(ghIds, [eloMode], "game", { gameId: ghGame, before: ghBefore, meta: ghMeta });
};
