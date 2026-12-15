let eloMode = null;
let eloResult = null;
let eloMult = 1;

const viewOf = (p) => forMode(p, eloMode);
const toInt = (v) => (v === "" ? 0 : parseInt(v, 10));
const isDuo = () => eloMode === "duo";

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

$("eloCancel").onclick = () => $("eloModal").classList.add("hidden");

function pickEloMode(m) {
  const changed = eloMode !== m;
  eloMode = m;
  $("modeSolo").classList.toggle("on", m === "solo");
  $("modeDuo").classList.toggle("on", m === "duo");
  if (changed || $("eloBoard").classList.contains("hidden")) buildEloBoard();
  else recalcElo();
}

$("modeSolo").onclick = () => pickEloMode("solo");
$("modeDuo").onclick = () => pickEloMode("duo");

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

function makeTeam(t) {
  const wrap = document.createElement("div");
  wrap.className = "team " + (t === 0 ? "won" : "lost");

  const title = document.createElement("div");
  title.className = "team-title";
  title.textContent = t === 0 ? "Position 1 · Won" : "Position 2 · Lost";
  wrap.append(title);

  const slots = document.createElement("div");
  slots.className = "slots";
  slots.append(makeSlot(t * 2, true), makeSlot(t * 2 + 1, true));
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

function buildEloBoard() {
  const box = $("eloBoard");
  box.innerHTML = "";

  if (isDuo()) {
    const teams = document.createElement("div");
    teams.className = "teams";
    teams.append(makeTeam(0), makeTeam(1));
    box.append(teams);
  } else {
    const slots = document.createElement("div");
    slots.className = "slots";
    for (let i = 0; i < 4; i++) slots.append(makeSlot(i, false));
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
  el.textContent = "Current Elo: " + fmt(eloOf(viewOf(p)));
  info.append(nm, us, el);
  h.append(makeAvatar(p), info);
}

function readSlots() {
  const duo = isDuo();
  return [0, 1, 2, 3].map(i => {
    const id = $(`e${i}_id`).value.trim();
    const p = id === "" ? null : players.find(x => x.id === id);
    const team = i < 2 ? 0 : 1;
    renderSlotHead(i, id, p);
    return {
      i, id, p,
      perfV: $(`e${i}_perf`).value.trim(),
      impV: $(`e${i}_imp`).value.trim(),
      ptsV: (duo ? $(`t${team}_pts`) : $(`e${i}_pts`)).value.trim(),
      posV: duo ? String(team + 1) : $(`e${i}_pos`).value,
    };
  });
}

function findProblem(slots, filled, multV) {
  const duo = isDuo();
  const plain = /^\d{0,9}$/;

  if (!(multV === "" || (/^\d+(\.\d+)?$/.test(multV) && eloMult > 0))) return "Elo Multiplier must be a number above 0.";
  if (duo && slots.some(r => r.id === "")) return "Fill in both players of each team.";
  if (!duo && filled.length < 2) return "Fill in at least 2 players.";
  if (filled.some(r => !r.p)) return "One of the IDs doesn't match a player.";
  if (new Set(filled.map(r => r.id)).size !== filled.length) return "Each player can only be used once.";
  if (filled.some(r => !plain.test(r.perfV) || !plain.test(r.impV))) return "Perfect and Imperfect Predictions must be plain numbers.";
  if (filled.some(r => !plain.test(r.ptsV))) return "Points must be a plain number (like 90).";
  if (duo) return "";

  if (filled.some(r => r.posV === "")) return "Choose a position for every player.";
  if (new Set(filled.map(r => r.posV)).size !== filled.length) return "Each position can only be used once.";
  const positions = filled.map(r => Number(r.posV)).sort((a, b) => a - b);
  if (positions.some((x, k) => x !== k + 1)) return `With ${filled.length} players the positions must be 1 to ${filled.length}.`;
  return "";
}

function recalcElo() {
  const slots = readSlots();
  const filled = isDuo() ? slots : slots.filter(r => r.id !== "");
  const multV = $("e_mult").value.trim();
  eloMult = multV === "" ? 1 : parseFloat(multV);

  for (const r of slots) {
    $(`e${r.i}_calc`).textContent = "—";
    $(`e${r.i}_why`).textContent = "";
  }
  eloResult = null;
  $("eloError").textContent = "";

  const problem = findProblem(slots, filled, multV);
  if (problem) {
    $("eloMsg").textContent = problem;
    $("eloSave").disabled = true;
    return;
  }

  const inputs = filled.map(r => ({
    perf: toInt(r.perfV), imp: toInt(r.impV), pts: toInt(r.ptsV), pos: Number(r.posV),
  }));
  const results = eloChanges(
    filled.map((r, k) => entryOf(viewOf(r.p), inputs[k].pos, inputs[k].perf, inputs[k].imp, inputs[k].pts)),
    eloMode, eloMult);

  filled.forEach((r, k) => {
    const change = results[k].change;
    $(`e${r.i}_calc`).textContent = change > 0 ? "+" + change : change === 0 ? "+0" : String(change);
    $(`e${r.i}_why`).textContent = results[k].why;
  });

  eloResult = filled.map((r, k) => ({
    id: r.id,
    position: inputs[k].pos,
    perfect: inputs[k].perf,
    imperfect: inputs[k].imp,
    points: inputs[k].pts,
    change: results[k].change,
  }));

  $("eloMsg").textContent = "Check the Calculated Elo of each player, then press Save.";
  $("eloSave").disabled = false;
}

$("eloSave").onclick = async () => {
  if (!eloResult) return;
  $("eloSave").disabled = true;

  const ids = eloResult.map(r => r.id);
  const before = ghSnapshot(ids, eloMode);
  const gameId = ghNewId();
  const meta = {};
  for (const r of eloResult)
    meta[r.id] = { position: r.position, perfect: r.perfect, imperfect: r.imperfect, points: r.points, mult: eloMult };

  const { error } = await db.rpc(isDuo() ? "apply_elo_game_duo" : "apply_elo_game", {
    p_password: adminPassword,
    p_data: eloResult,
  });
  if (error) {
    $("eloError").textContent = "Save failed: " + error.message;
    $("eloSave").disabled = false;
    return;
  }

  $("eloModal").classList.add("hidden");
  await loadPlayers();

  const lossRows = [];
  for (const id of ids) {
    const p = players.find(x => x.id === id);
    const b = before[id];
    if (!p || !b) continue;
    const lost = n0(viewOf(p).games_lost) > n0(b.games_lost);
    const cur = lost ? n0(b.game_loss_streak) + 1 : 0;
    lossRows.push({ player_id: id, mode: eloMode, game_loss_streak: cur, game_best_loss_streak: Math.max(n0(b.game_best_loss_streak), cur) });
  }
  const ls = await db.rpc("set_loss_streaks", { p_password: adminPassword, p_rows: lossRows });
  if (ls.error) alert("Game saved, but the loss streaks could not be saved: " + ls.error.message);
  await loadPlayers();

  await logHistory(ids, [eloMode], "game", { gameId, before, meta });
};
