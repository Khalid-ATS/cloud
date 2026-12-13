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

/* ================= NEW ELO SYSTEM (Solos and Duos) =================
   Winners (position 1, or the winning team in Duos):
     gain = round( (opponents' Elo added together - your Elo) / number of opponents ) x WIN_MULT
     (never below 0 before the minimum, and never below MIN_GAIN)
   Losers:
     look at the opponents who finished above you AND have LOWER Elo than you
     (Duos: the winning team. Solos: players with a better position)
     loss = (your Elo - their Elo) for each of them, added together, then ÷ LOSS_DIV
     if nobody like that exists you lose MIN_LOSS. You can never go below 0 Elo.
   Solos only: the points-gap multiplier for 1st/2nd (see pointsGapMultOf).
   Everything else (first-win bonus, predictions, streaks, points, rank decay)
   no longer changes Elo. They are still saved as stats.
*/
const WIN_MULT = 1.2;
const LOSS_DIV = 2;
const MIN_GAIN = 20;
const MIN_LOSS = 20;

// entries: [{ elo, pos, pts }]  elo = Elo BEFORE the game. Duos: pos 1 = won team, pos 2 = lost team.
// Returns [{ change, why }] in the same order.
function eloChanges(entries, mode, mult) {
  const duo = mode === "duo";
  return entries.map((r) => {
    const won = r.pos === 1;
    let change, why;

    if (won) {
      const opps = duo ? entries.filter(o => o.pos !== 1) : entries.filter(o => o !== r);
      const sum = opps.reduce((s, o) => s + o.elo, 0);
      const diff = Math.max(sum - r.elo, 0);
      const half = opps.length ? Math.round(diff / opps.length) : 0;
      change = Math.round(half * WIN_MULT * mult);
      why = `opponents ${sum} - you ${r.elo} = ${diff} ÷ ${opps.length} = ${half} · ×${WIN_MULT}`;
      if (change < MIN_GAIN) { change = MIN_GAIN; why += ` · minimum +${MIN_GAIN}`; }
    } else {
      const above = duo ? entries.filter(o => o.pos === 1) : entries.filter(o => o.pos < r.pos);
      const lower = above.filter(o => o.elo < r.elo);
      const sum = lower.reduce((s, o) => s + (r.elo - o.elo), 0);
      let loss = Math.round(sum / LOSS_DIV * mult);
      why = lower.length
        ? `${lower.map(o => r.elo + "-" + o.elo).join(" + ")} = ${sum} · ÷${LOSS_DIV}`
        : `no lower-Elo opponent above you`;
      if (loss < MIN_LOSS) { loss = MIN_LOSS; why += ` · minimum -${MIN_LOSS}`; }
      change = -loss;
    }

    if (!duo) {
      const gapMult = pointsGapMultOf(entries, r);
      if (gapMult !== 1) {
        change = Math.round(change > 0 ? change * gapMult : change / gapMult);
        why += ` · ${won ? "×" : "÷"}${gapMult.toFixed(2)} (points gap)`;
      }
    }

    if (mult !== 1) why += ` · ×${mult} (manual)`;
    if (change < 0) change = -Math.min(-change, r.elo) || 0;   // can't go below 0 Elo
    return { change, why };
  });
}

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

  const results = eloChanges(
    filled.map(r => ({ elo: r.elo, pos: r.pos, pts: r.ptsV === "" ? 0 : parseInt(r.ptsV, 10) })),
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

  const results = eloChanges(rows.map(r => ({ elo: r.elo, pos: r.pos })), "duo", mult);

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
