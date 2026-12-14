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

/* Opponent strength: only REDUCES gains. x1 against equal or stronger opponents, less against weaker ones (down to x0) */
const opponentStrengthOf = (avgOpp, elo) =>
  avgOpp + elo === 0 ? 1 : Math.min(1, (2 * avgOpp) / (avgOpp + elo));

/* ================= NEW ELO SYSTEM (Solos and Duos) =================
   WINNER (position 1, or the winning team in Duos):
     half = round( max(opponents' Elo added together - your Elo, 0) / number of opponents )
     gain = round( half x WIN_MULT x manual multiplier x position multiplier (Solos) x opponent strength )
     opponent strength = 2 x (average opponent Elo) / (average opponent Elo + your Elo)   (never more than x1: x1 vs equal or stronger players, less vs weaker players)
     Winner floor: gain is never less than WIN_FLOOR_PCT x average opponent Elo x opponent strength, and never less than MIN_WIN_GAIN, so a win ALWAYS gives Elo (even for the highest-Elo player).
     First win (0 wins before this game): bonus ADDED = round( (average opp Elo + highest opp Elo) / 2 x FIRST_WIN_MULT )
     If EVERYONE in the game has 0 Elo: the winner gets ALL_ZERO_WIN.

   LOSS (everyone who didn't win):
     S = (your Elo - their Elo) for every opponent ABOVE you with LOWER Elo than you, added together
     loss = round( S / LOSS_DIV x manual multiplier x position multiplier (Solos) )

   SOLOS 2nd and 3rd place can also GAIN (only if they already have at least 1 win):
     gain = round( max(average Elo of the players BELOW you - your Elo, 0) x WIN_MULT x manual x position multiplier x opponent strength )
     result = gain - loss.  2nd place's gain can never be more than 3/4 of 1st place's gain.
   SOLOS 4th place never gains and always loses at least FOURTH_LOSS_PCT of their own Elo.
   ORDER: base gain/loss x position (Solos) -> GAIN CAP (a gain can't be more than MAX_GAIN_PCT x highest Elo in the game x manual multiplier)
          -> THEN x WIN_MULT (winners), predictions, streak (gains only) and points -> first-win bonus added at the end.

   Solos only: position multiplier (POS_MULT).
   Only YOUR OWN points count (points multiplier: multiplies gains, divides losses). Other players' points never change your Elo; their Elo (going into the game) does.
   You can never go below 0 Elo.
*/
const WIN_MULT = 1.2;
const LOSS_DIV = 2;
const POS_MULT = { 1: 4, 2: 3, 3: 2, 4: 1 };   // Solos only
const FIRST_WIN_MULT = 0.5;
const ALL_ZERO_WIN = 240;
const FOURTH_LOSS_PCT = 0.10;
const WIN_FLOOR_PCT = 0.15;  // a winner always earns at least this share of the average opponent Elo (scaled down by opponent strength), even if they are above everyone
const MIN_WIN_GAIN = 10;    // a win can NEVER give less than this (scaled by the manual multiplier)
const MAX_GAIN_PCT = 0.25;   // one game can never give more than this share of the HIGHEST Elo in that game (scaled by the manual multiplier)

// entries: [{ elo, pos, pts, wins }]  elo and wins = values BEFORE the game. Duos: pos 1 = won team, pos 2 = lost team.
// Returns [{ change, why }] in the same order.
function eloChanges(entries, mode, mult) {
  const duo = mode === "duo";
  const allZero = entries.every(o => o.elo === 0);

  const results = entries.map((r) => {
    const won = r.pos === 1;
    const posM = duo ? 1 : (POS_MULT[r.pos] || 1);
    let change, why;

    if (won) {
      const opps = duo ? entries.filter(o => o.pos !== 1) : entries.filter(o => o !== r);
      const sum = opps.reduce((s, o) => s + o.elo, 0);
      if (allZero) {
        change = Math.round(ALL_ZERO_WIN * mult);
        why = `everyone has 0 Elo · +${ALL_ZERO_WIN}`;
      } else {
        const diff = Math.max(sum - r.elo, 0);
        const half = opps.length ? Math.round(diff / opps.length) : 0;
        const avgOpp = opps.length ? sum / opps.length : 0;
        const rel = opps.length ? opponentStrengthOf(avgOpp, r.elo) : 1;
        /* Winner floor: even if you are ABOVE everyone, you still earn a share of what the others have.
           The stronger the opponents (relative to you), the bigger it is; weak opponents shrink it. */
        const floorPart = avgOpp * WIN_FLOOR_PCT * rel;
        const diffPart = half * rel;
        const usedFloor = floorPart > diffPart;
        change = Math.round(Math.max(diffPart, floorPart) * mult * posM);
        why = `opponents ${sum} - you ${r.elo} = ${diff} ÷ ${opps.length} = ${half}`;
        if (usedFloor) why += ` · winner floor ${Math.round(floorPart)} (${WIN_FLOOR_PCT * 100}% of opponents' avg ${Math.round(avgOpp)}, ×${rel.toFixed(2)} strength)`;
        if (posM !== 1) why += ` · ×${posM} (position)`;
        if (!usedFloor && change !== 0 && rel !== 1) why += ` · ×${rel.toFixed(2)} (opponent strength)`;
      }
    } else {
      const above = duo ? entries.filter(o => o.pos === 1) : entries.filter(o => o.pos < r.pos);
      const lower = above.filter(o => o.elo < r.elo);
      const sum = lower.reduce((s, o) => s + (r.elo - o.elo), 0);
      let loss = Math.round(sum / LOSS_DIV * mult * posM);
      why = lower.length
        ? `${lower.map(o => r.elo + "-" + o.elo).join(" + ")} = ${sum} · ÷${LOSS_DIV}`
        : `no lower-Elo opponent above you`;
      if (posM !== 1) why += ` · ×${posM} (position)`;

      /* Cap the BASE loss at your own Elo BEFORE predictions/points are applied.
         Otherwise the "can't go below 0" floor hides the multipliers (e.g. 420 / 1.26 = 333 still gets floored to your whole Elo). */
      if (loss > r.elo) {
        loss = r.elo;
        why += ` · base loss capped at your Elo (${r.elo})`;
      }

      let gain = 0;
      if (!duo) {
        if (r.pos === 4) {
          /* 4th place never gains */
        } else if (r.wins > 0) {
          const below = entries.filter(o => o.pos > r.pos);
          const avgBelow = below.reduce((s, o) => s + o.elo, 0) / below.length;
          const rel = opponentStrengthOf(avgBelow, r.elo);
          gain = Math.round(Math.max(avgBelow - r.elo, 0) * WIN_MULT * mult * posM * rel);
          if (gain) why += ` · gain ${gain} (players below you avg ${Math.round(avgBelow)}, ×${rel.toFixed(2)} opponent strength)`;
        } else {
          why += ` · no gain until your first win`;
        }
      }
      change = gain - loss;
    }

    /* 1) Cap */
    if (!allZero && change > 0) {
      const cap = Math.round(Math.max(...entries.map(o => o.elo)) * MAX_GAIN_PCT * mult);
      if (change > cap) {
        change = cap;
        why += ` · capped at ${MAX_GAIN_PCT * 100}% of the highest Elo in the game (${cap})`;
      }
    }

    /* 2) After the cap: WIN_MULT (winners), predictions, streak (gains only), points */
    const nz = change !== 0;
    const gaining = change > 0;
    const losing = change < 0;
    let total = change;

    if (won && gaining && !allZero) {
      total *= WIN_MULT;
      why += ` · ×${WIN_MULT}`;
    }

    const perfM = predMultOf(r.perf || 0);
    const impM = predMultOf(r.imp || 0);
    if (gaining) total = total * perfM / impM;
    else if (losing) total = total / perfM * impM;
    if (nz && (perfM !== 1 || impM !== 1)) why += ` · ×${perfM}÷${impM} (predictions)`;

    /* Streak: only boosts gains. Win streak or loss streak, +0.1 per game */
    const streakCount = Math.max(0, r.streak || 0, r.lossStreak || 0);
    const streakMult = gaining ? (10 + streakCount) / 10 : 1;
    if (nz && streakMult !== 1) why += ` · ×${streakMult} (${(r.streak || 0) >= (r.lossStreak || 0) ? "win streak" : "loss streak"})`;

    const ptsMult = pointsMultOf(r.pts || 0);
    if (nz && ptsMult !== 1) why += ` · ${losing ? "÷" : "×"}${ptsMult.toFixed(3)} (points)`;

    change = Math.round(losing ? total * streakMult / ptsMult : total * streakMult * ptsMult) || 0;

    if (mult !== 1) why += ` · ×${mult} (manual)`;

    // A win never gives 0 (or less than the minimum), no matter the cap/rounding
    if (won && !allZero) {
      const minGain = Math.max(1, Math.round(MIN_WIN_GAIN * mult));
      if (change < minGain) { change = minGain; why += ` · minimum win gain (${minGain})`; }
    }

    // Solos: 4th place always loses at least FOURTH_LOSS_PCT of their Elo
    if (!duo && r.pos === 4) {
      const floor = Math.round(r.elo * FOURTH_LOSS_PCT);
      if (-change < floor) { change = -floor; why += ` · 4th place loses at least ${FOURTH_LOSS_PCT * 100}% of your Elo`; }
    }

    // First win: placement bonus based on who they beat
    if (won && r.wins === 0 && !allZero) {
      const opps = duo ? entries.filter(o => o.pos !== 1) : entries.filter(o => o !== r);
      if (opps.length) {
        const avg = opps.reduce((s, o) => s + o.elo, 0) / opps.length;
        const high = Math.max(...opps.map(o => o.elo));
        const bonus = Math.round((avg + high) / 2 * FIRST_WIN_MULT);
        change += bonus;
        why += ` · +${bonus} first win (avg ${Math.round(avg)}, highest ${high})`;
      }
    }

    return { change, why };
  });

  // Solos: 2nd place can never gain more than 3/4 of what 1st place gains
  if (!duo) {
    const i1 = entries.findIndex(o => o.pos === 1), i2 = entries.findIndex(o => o.pos === 2);
    if (i1 >= 0 && i2 >= 0 && results[i1].change > 0) {
      const cap = Math.round(results[i1].change * 3 / 4);
      if (results[i2].change > cap) { results[i2].change = cap; results[i2].why += ` · capped at 3/4 of 1st place`; }
    }
  }

  // can't go below 0 Elo
  results.forEach((x, i) => { if (x.change < 0) x.change = -Math.min(-x.change, entries[i].elo) || 0; });
  return results;
}

let eloMode = null;

const viewOf = (p) => forMode(p, eloMode);
const netOf = (p) =>
  n0(viewOf(p).gross_elo_earned) - n0(viewOf(p).gross_elo_lost);
const sgn = (x) => (x > 0 ? "+" : "") + x;

const pointsMultOf = (pts) => 1 + pts / 1000;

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

  const results = eloChanges(
    filled.map(r => ({
      elo: r.elo, pos: r.pos, wins: n0(viewOf(r.p).games_won),
      streak: n0(viewOf(r.p).game_streak), lossStreak: n0(viewOf(r.p).game_loss_streak),
      perf: r.perfV === "" ? 0 : parseInt(r.perfV, 10),
      imp: r.impV === "" ? 0 : parseInt(r.impV, 10),
      pts: r.ptsV === "" ? 0 : parseInt(r.ptsV, 10),
    })),
    "solo", mult);

  filled.forEach((r, i) => {
    r.change = results[i].change;
    $(`e${r.i}_calc`).textContent = r.change > 0 ? "+" + r.change : r.change === 0 ? "+0" : String(r.change);
    $(`e${r.i}_why`).textContent = results[i].why;
  });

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

  const results = eloChanges(rows.map(r => ({
    elo: r.elo, pos: r.pos, wins: n0(viewOf(r.p).games_won),
    streak: n0(viewOf(r.p).game_streak), lossStreak: n0(viewOf(r.p).game_loss_streak),
    perf: r.perfV === "" ? 0 : parseInt(r.perfV, 10),
    imp: r.impV === "" ? 0 : parseInt(r.impV, 10),
    pts: r.ptsV === "" ? 0 : parseInt(r.ptsV, 10),
  })), "duo", mult);

  rows.forEach((r, i) => {
    r.change = results[i].change;
    $(`e${r.i}_calc`).textContent = r.change > 0 ? "+" + r.change : r.change === 0 ? "+0" : String(r.change);
    $(`e${r.i}_why`).textContent = results[i].why;
  });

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
