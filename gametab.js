/* ---------- Game History tab ---------- */
let gtGames = [];          // every saved game, oldest first (each has .number)
let gtLoaded = false;
let gtLoading = false;
let gtErr = "";
let gtFilter = "all";      // all | solo | duo
let gtCount = 30;          // how many games are shown before "Show more"
let gtCur = null;          // the game open in the popup
let gtEd = null;           // the edit form's state while editing
let gtStatus = "";         // message under the Refresh All Games button
let gtBusy = false;        // true while a refresh is running

const gtEl = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function gtInvalidate() {
  gtLoaded = false;
  if (!$("history").classList.contains("hidden")) gtLoad();
}

function gtTabShown() {
  if (!gtLoaded) gtLoad(); else gtRender();
}

async function gtLoad() {
  if (gtLoading) return;
  gtLoading = true;
  gtErr = "";
  gtRender();
  try {
    const rows = [];
    let from = 0;
    while (true) {
      const { data, error } = await db.from("elo_history").select(GH_COLS)
        .order("played_at", { ascending: true }).order("id", { ascending: true })
        .range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
      from += 1000;
    }

    const chains = new Map();
    const prevOf = new Map();
    for (const r of rows) {
      const k = r.player_id + "|" + r.mode;
      const c = chains.get(k) || [];
      prevOf.set(r.id, c.length ? c[c.length - 1] : null);
      c.push(r);
      chains.set(k, c);
    }

    // Rows saved by the same game share a game_id. Older rows have none, so rows saved at the same moment are grouped.
    const groups = new Map();
    for (const r of rows) {
      if (r.source !== "game") continue;
      const key = r.game_id || (r.mode + "|" + r.played_at);
      if (!groups.has(key)) groups.set(key, { key, mode: r.mode, played_at: r.played_at, rows: [] });
      groups.get(key).rows.push(r);
    }

    const games = [...groups.values()].sort((a, b) => Date.parse(a.played_at) - Date.parse(b.played_at));
    games.forEach((g, i) => {
      g.number = i + 1;
      g.legacy = g.rows.some(r => !r.stats_before);
      g.members = g.rows.map(r => gtMember(r, g.mode, prevOf.get(r.id)));
      g.members.sort((a, b) => (a.pos ?? 9) - (b.pos ?? 9) || a.name.localeCompare(b.name));
      g.editable = !g.legacy && g.members.every(m => m.p);
    });
    gtGames = games;
    gtLoaded = true;
  } catch (e) {
    gtErr = (e && e.message) || String(e);
  }
  gtLoading = false;
  gtRender();
}

function gtMember(row, mode, prev) {
  const d = ghDelta(row, prev);
  const before = row.stats_before ? ghElo(row.stats_before) : (prev ? n0(prev.elo) : 0);
  const after = n0(row.elo);
  const won = d.games_won > 0;
  const meta = row.stats_after && row.stats_after._game;
  let pos = meta && meta.position ? Number(meta.position) : null;
  if (pos === null) pos = mode === "duo" ? (won ? 1 : 2) : (won ? 1 : null);
  const p = players.find(x => x.id === row.player_id) || null;
  return {
    row, p, d, won, pos, before, after,
    name: p ? p.display_name : "Player #" + row.player_id,
    change: after - before,
    perf: d.perfect_predictions, imp: d.imperfect_predictions, pts: d.career_points,
    mult: meta && meta.mult > 0 ? Number(meta.mult) : 1,
  };
}

const gtPosText = (mode, pos) =>
  pos === null || pos === undefined ? "—" : mode === "duo" ? (pos === 1 ? "1 · Won" : "2 · Lost") : String(pos);

/* ---------- The list ---------- */
function gtRender() {
  const list = $("gtList");
  if (!list) return;

  const seg = $("gtSeg");
  seg.innerHTML = "";
  for (const [k, label] of [["all", "All"], ["solo", "Solos"], ["duo", "Duos"]]) {
    const b = gtEl("button", k === gtFilter ? "on" : "", label);
    b.type = "button";
    b.onclick = () => { gtFilter = k; gtCount = 30; gtRender(); };
    seg.append(b);
  }
  const trio = gtEl("button", "", "Trios");
  trio.type = "button";
  trio.disabled = true;
  seg.append(trio);

  const bar = $("gtAdminBar");
  if (bar) {
    bar.innerHTML = "";
    if (adminPassword) {
      const all = gtEl("button", "btn", gtBusy ? "Refreshing…" : "Refresh All Games");
      all.type = "button";
      all.disabled = gtBusy;
      all.title = "Recalculate every game with the current Elo formula";
      all.onclick = gtRefreshAll;
      bar.append(all);
      if (gtStatus) bar.append(gtEl("div", "note", gtStatus));
    }
  }

  $("gtMore").classList.add("hidden");
  if (gtLoading && !gtGames.length) { list.innerHTML = `<div class="empty">Loading games…</div>`; return; }
  if (gtErr) { list.innerHTML = ""; list.append(gtEl("div", "empty", "Could not load the games: " + gtErr)); return; }

  const q = $("search").value.trim().toLowerCase();
  const shown = gtGames.filter(g => {
    if (gtFilter !== "all" && g.mode !== gtFilter) return false;
    if (!q) return true;
    return g.members.some(m => m.name.toLowerCase().includes(q) ||
      (m.p && (m.p.username.toLowerCase().includes(q) || m.p.id.toLowerCase().includes(q))));
  }).reverse();   // newest first

  if (!shown.length) { list.innerHTML = `<div class="empty">No games found.</div>`; return; }

  const frag = document.createDocumentFragment();
  for (const g of shown.slice(0, gtCount)) {
    const card = gtEl("div", "gt-card");
    const top = gtEl("div", "gt-top");
    top.append(gtEl("div", "gt-title", "Game Number #" + g.number));
    top.append(gtEl("div", "gt-mode", modeLabel(g.mode)));
    card.append(top);
    card.append(gtEl("div", "gt-date", GH_DATE.format(Date.parse(g.played_at))));

    const who = gtEl("div", "gt-who");
    for (const m of g.members) who.append(gtEl("span", "gt-chip" + (m.won ? " win" : ""), m.name));
    card.append(who);

    const btn = gtEl("button", "btn view", "View Game");
    btn.type = "button";
    btn.onclick = () => gtOpen(g);
    card.append(btn);
    frag.append(card);
  }
  list.replaceChildren(frag);

  if (shown.length > gtCount) {
    const more = $("gtMore");
    more.classList.remove("hidden");
    more.textContent = "Show more (" + (shown.length - gtCount) + " left)";
    more.onclick = () => { gtCount += 30; gtRender(); };
  }
}

/* ---------- The popup: view ---------- */
function gtOpen(g) {
  gtCur = g;
  gtEd = null;
  gtShowView();
  $("gameModal").classList.remove("hidden");
}

function gtClose() {
  $("gameModal").classList.add("hidden");
  gtCur = null;
  gtEd = null;
}

function gtHeader(g, extra) {
  const wrap = document.createElement("div");
  wrap.append(gtEl("h2", "", "Game Number #" + g.number + (extra || "")));
  wrap.append(gtEl("div", "note", modeLabel(g.mode) + " · " + GH_DATE.format(Date.parse(g.played_at))));
  return wrap;
}

function gtTable(headers) {
  const box = gtEl("div", "gt-tablewrap");
  const t = gtEl("table", "gt-table");
  const hr = document.createElement("tr");
  for (const h of headers) hr.append(gtEl("th", "", h));
  const head = document.createElement("thead");
  head.append(hr);
  t.append(head, document.createElement("tbody"));
  box.append(t);
  return { box, body: t.querySelector("tbody") };
}

function gtShowView() {
  const g = gtCur;
  const body = $("gameBody");
  body.innerHTML = "";
  $("gameErr").textContent = "";
  body.append(gtHeader(g));

  const tb = gtTable(["Position", "Player", "Result", "Perfect", "Imperfect", "Points", "Elo Before", "Elo Change", "Elo After"]);
  for (const m of g.members) {
    const tr = document.createElement("tr");
    const cells = [
      gtPosText(g.mode, m.pos), m.name, m.won ? "Won" : "Lost",
      fmt(m.perf), fmt(m.imp), fmt(m.pts), fmt(m.before), ghSigned(m.change), fmt(m.after),
    ];
    cells.forEach((c, i) => {
      const td = gtEl("td", i === 2 ? (m.won ? "gt-won" : "gt-lost") : i === 7 ? (m.change > 0 ? "gt-won" : m.change < 0 ? "gt-lost" : "") : "", c);
      tr.append(td);
    });
    tb.body.append(tr);
  }
  body.append(tb.box);

  $("gameMsg").textContent = g.legacy
    ? "This game was saved before detailed history existed, so some numbers (like points and perfects) are not available and it can't be edited. You can still delete it."
    : !g.members.every(m => m.p) ? "A player in this game no longer exists, so it can't be edited."
    : !adminPassword ? "To edit this game, log in through the Admin Panel first." : "";

  const act = $("gameActions");
  act.innerHTML = "";
  const close = gtEl("button", "btn secondary", "Close");
  close.onclick = gtClose;
  act.append(close);
  if (adminPassword) {
    const del = gtEl("button", "btn danger", "Delete Game");
    del.onclick = gtDelete;
    act.append(del);
    const rf = gtEl("button", "btn secondary", "Refresh Game");
    rf.id = "gtRefreshBtn";
    rf.title = "Recalculate this game with the current Elo formula";
    rf.onclick = gtRefreshOne;
    act.append(rf);
    const edit = gtEl("button", "btn", "Edit Game");
    edit.disabled = !g.editable;
    edit.onclick = gtShowEdit;
    act.append(edit);
  }
}

async function gtDelete() {
  const g = gtCur;
  const names = g.members.map(m => m.name).join(", ");
  if (!confirm("Delete Game Number #" + g.number + " for everyone in it (" + names + ")? Their Elo and stats from this game are undone. This can't be reversed.")) return;
  $("gameErr").textContent = "";
  try {
    if (g.rows[0].game_id) await ghDeleteGame(g.rows[0]);
    else for (const r of g.rows) await ghDeleteGame(r);
    gtClose();
    await gtLoad();
  } catch (e) {
    $("gameErr").textContent = "Delete failed: " + (e.message || e);
  }
}

/* ---------- The popup: edit ---------- */
function gtShowEdit() {
  const g = gtCur;
  const duo = g.mode === "duo";
  const body = $("gameBody");
  body.innerHTML = "";
  $("gameErr").textContent = "";
  body.append(gtHeader(g, " · Editing"));

  gtEd = { members: [], multEl: null };

  const tb = gtTable(["Player", duo ? "Result" : "Position", "Perfect", "Imperfect", "Points", "Elo Before", "Elo Change", "Elo After"]);
  for (const m of g.members) {
    const st = {
      m, dirty: false, manual: false,
      eloBefore: ghElo(m.row.stats_before),
      b: m.row.stats_before,
    };
    const tr = document.createElement("tr");

    tr.append(gtEl("td", "", m.name));

    const posTd = document.createElement("td");
    const pos = document.createElement("select");
    pos.className = "gt-sel";
    const opts = duo ? [["1", "Won"], ["2", "Lost"]] : [["", "Choose"], ["1", "1"], ["2", "2"], ["3", "3"], ["4", "4"]];
    for (const [v, l] of opts) { const o = document.createElement("option"); o.value = v; o.textContent = l; pos.append(o); }
    pos.value = m.pos === null ? "" : String(m.pos);
    posTd.append(pos);
    tr.append(posTd);

    const mk = (val) => { const i = document.createElement("input"); i.className = "gt-in"; i.inputMode = "numeric"; i.autocomplete = "off"; i.value = String(val); return i; };
    const perf = mk(m.perf), imp = mk(m.imp), pts = mk(m.pts);
    for (const i of [perf, imp, pts]) { const td = document.createElement("td"); td.append(i); tr.append(td); }

    tr.append(gtEl("td", "", fmt(st.eloBefore)));

    const chg = mk(m.change);
    chg.inputMode = "text";
    const chgTd = document.createElement("td"); chgTd.append(chg); tr.append(chgTd);

    const after = gtEl("td", "", fmt(m.after));
    tr.append(after);

    st.els = { pos, perf, imp, pts, chg, after };
    gtEd.members.push(st);
    tb.body.append(tr);

    const touch = () => { st.dirty = true; st.manual = false; gtRecalc(); };
    perf.oninput = imp.oninput = touch;
    pos.onchange = () => {
      if (duo) for (const o of gtEd.members) { o.dirty = true; o.manual = false; }
      touch();
    };
    pts.oninput = () => {
      if (duo) for (const o of gtEd.members) {
        if (o !== st && o.els.pos.value === st.els.pos.value) { o.els.pts.value = pts.value; o.dirty = true; o.manual = false; }
      }
      touch();
    };
    chg.oninput = () => { st.manual = true; gtRecalc(false); };
  }
  body.append(tb.box);

  const mrow = gtEl("div", "gt-mult");
  mrow.append(gtEl("label", "", "Elo Multiplier (optional)"));
  const mult = document.createElement("input");
  mult.className = "gt-in";
  mult.placeholder = "e.g. 2";
  const mv = g.members.map(m => m.mult).find(x => x !== 1);
  mult.value = mv && mv !== 1 ? String(mv) : "";
  mult.oninput = () => { for (const o of gtEd.members) { o.dirty = true; o.manual = false; } gtRecalc(); };
  gtEd.multEl = mult;
  mrow.append(mult);
  body.append(mrow);

  $("gameMsg").textContent = "Change the Position, Perfect, Imperfect or Points of a player and their Elo Change is recalculated with the normal Elo formula (you can still type your own Elo Change over it). Saving fixes this game, the players' later games, their current stats, rankings and the line chart.";

  const act = $("gameActions");
  act.innerHTML = "";
  const cancel = gtEl("button", "btn secondary", "Cancel");
  cancel.onclick = gtShowView;
  const save = gtEl("button", "btn", "Save Changes");
  save.id = "gtSaveBtn";
  save.onclick = gtSave;
  act.append(cancel, save);
}

const gtInt = (s) => (/^\d{0,9}$/.test(s.trim()) ? (s.trim() === "" ? 0 : parseInt(s.trim(), 10)) : null);

// Reads the form. Returns { ok, error, rows, mult }.
function gtRead() {
  const g = gtCur, duo = g.mode === "duo";
  const multV = gtEd.multEl.value.trim();
  const mult = multV === "" ? 1 : parseFloat(multV);
  if (!(multV === "" || (/^\d+(\.\d+)?$/.test(multV) && mult > 0))) return { error: "Elo Multiplier must be a number above 0." };

  const rows = [];
  for (const st of gtEd.members) {
    const e = st.els;
    const perf = gtInt(e.perf.value), imp = gtInt(e.imp.value), pts = gtInt(e.pts.value);
    if (perf === null || imp === null) return { error: "Perfect and Imperfect must be plain numbers." };
    if (pts === null) return { error: "Points must be a plain number." };
    if (e.pos.value === "") return { error: "Choose a position for every player." };
    rows.push({ st, perf, imp, pts, pos: Number(e.pos.value) });
  }
  if (duo) {
    if (!rows.some(r => r.pos === 1) || !rows.some(r => r.pos === 2)) return { error: "Duos needs at least one winner and one loser." };
  } else if (new Set(rows.map(r => r.pos)).size !== rows.length) {
    return { error: "Each player needs a different position." };
  }
  return { rows, mult };
}

function gtRecalc(fill = true) {
  const r = gtRead();
  const err = $("gameErr");
  const save = $("gtSaveBtn");

  if (r.rows && fill) {
    const entries = r.rows.map(x => ({
      elo: x.st.eloBefore, wins: n0(x.st.b.games_won), streak: n0(x.st.b.game_streak), lossStreak: n0(x.st.b.game_loss_streak),
      pos: x.pos, perf: x.perf, imp: x.imp, pts: x.pts,
    }));
    const changes = ghCalcGame(entries, gtCur.mode, r.mult);
    r.rows.forEach((x, i) => { if (x.st.dirty && !x.st.manual) x.st.els.chg.value = String(changes[i]); });
  }

  // "Elo After" column + validation of the typed Elo Change
  let bad = r.error || "";
  for (const st of gtEd.members) {
    const v = st.els.chg.value.trim();
    const ok = /^[+-]?\d{1,9}$/.test(v);
    st.els.chg.classList.toggle("invalid", !ok);
    if (!ok) { st.els.after.textContent = "—"; bad = bad || "Elo Change must be a whole number like 20 or -10."; continue; }
    const c = parseInt(v, 10);
    st.els.after.textContent = fmt(Math.max(st.eloBefore + c, 0));
  }
  err.textContent = bad;
  if (save) save.disabled = !!bad;
}

async function gtSave() {
  const g = gtCur;
  const r = gtRead();
  if (r.error) { $("gameErr").textContent = r.error; return; }
  const duo = g.mode === "duo";

  const jobs = [];
  for (const x of r.rows) {
    const m = x.st.m;
    const raw = parseInt(x.st.els.chg.value.trim().replace(/^\+/, ""), 10);
    if (Number.isNaN(raw)) { $("gameErr").textContent = "Elo Change must be a whole number."; return; }
    const change = raw < 0 ? -Math.min(-raw, x.st.eloBefore) : raw;   // can't drop below 0 Elo
    const won = x.pos === 1;
    const d = {
      games_won: won ? 1 : 0, games_lost: won ? 0 : 1,
      gross_elo_earned: Math.max(change, 0), gross_elo_lost: Math.max(-change, 0),
      perfect_predictions: x.perf, imperfect_predictions: x.imp, career_points: x.pts,
    };
    const same = GH_ADD.every(k => n0(m.d[k]) === d[k]) && m.pos === x.pos && m.mult === r.mult;
    if (same) continue;
    jobs.push({ m, d, meta: { position: x.pos, perfect: x.perf, imperfect: x.imp, points: x.pts, mult: r.mult } });
  }
  if (!jobs.length) { $("gameErr").textContent = "Nothing was changed."; return; }

  const save = $("gtSaveBtn");
  save.disabled = true;
  save.textContent = "Saving…";
  $("gameErr").textContent = "";

  try {
    const patches = [];
    const writes = [];
    for (const j of jobs) {
      const chain = await ghChain(j.m.row.player_id, g.mode);
      const plan = ghEditPlan(chain, j.m.row.id, j.d, j.meta);
      patches.push(...plan.patches);
      writes.push({ p: j.m.p, stats: plan.finalStats });
    }

    const res = await db.rpc("delete_game_entries", { p_password: adminPassword, p_delete_ids: [], p_patch: patches });
    if (res.error) throw res.error;

    for (const w of writes) {
      const wr = await ghWriteStats(w.p, g.mode, w.stats);
      if (wr.error) {
        await loadPlayers();
        throw new Error("The game was updated in the history, but " + w.p.display_name + "'s totals could not be saved (" + wr.error.message + "). Fix their numbers by hand in Update Info.");
      }
    }

    lcCache.clear();
    await loadPlayers();
    gtLoaded = false;
    await gtLoad();
    const again = gtGames.find(x => x.key === g.key);
    if (again) { gtCur = again; gtEd = null; gtShowView(); $("gameMsg").textContent = "Saved. The game, the players' stats, rankings and line chart are all updated."; }
    else gtClose();
  } catch (e) {
    $("gameErr").textContent = "Save failed: " + (e.message || e);
    save.disabled = false;
    save.textContent = "Save Changes";
  }
}


/* ---------- Refresh Game: redo saved games with the CURRENT Elo formula ---------- */
const GH_ALLKEYS = [...STAT_KEYS, ...LOSS_KEYS];
const ghSameStats = (a, b) => !!a && !!b && GH_ALLKEYS.every(k => n0(a[k]) === n0(b[k]));
const ghSameMeta = (a, b) => !!a && !!b && ["position", "perfect", "imperfect", "points", "mult"].every(k => Number(a[k]) === Number(b[k]));

// Pure planning step (no database calls). rows = every elo_history row, oldest first.
// onlyKey = refresh just that game (its later games keep their own Elo changes);
// onlyKey undefined = refresh EVERY game in order, each one using the Elo its players really had going into it.
// Returns { patches, writes: [{ id, mode, stats }], report: [{ key, who: [{ id, from, to }] }], recomputed, skipped }.
function gtPlanRefresh(rows, playerList, onlyKey) {
  const prevOf = new Map(), last = new Map();
  for (const r of rows) {
    const k = r.player_id + "|" + r.mode;
    prevOf.set(r.id, last.get(k) || null);
    last.set(k, r);
  }
  const groups = new Map();
  for (const r of rows) {
    if (r.source !== "game") continue;
    const gk = r.game_id || (r.mode + "|" + r.played_at);
    if (!groups.has(gk)) groups.set(gk, { key: gk, mode: r.mode, rows: [] });
    groups.get(gk).rows.push(r);
  }

  const st = new Map();   // player|mode -> { state, dirty }   dirty = an earlier game of theirs was changed, so later games must be replayed
  const stOf = (k) => { if (!st.has(k)) st.set(k, { state: null, dirty: false, frozen: false }); return st.get(k); };
  const patches = new Map();
  const report = [];
  const done = new Set();
  let recomputed = 0, skipped = 0;

  for (const r of rows) {
    if (done.has(r.id)) continue;
    if (r.source !== "game") {               // manual edit from Update Info: an exact snapshot, keep it
      const s = stOf(r.player_id + "|" + r.mode);
      if (r.stats_after) { s.state = ghClean(r.stats_after); s.dirty = false; s.frozen = false; }
      continue;
    }
    const g = groups.get(r.game_id || (r.mode + "|" + r.played_at));
    g.rows.forEach(x => done.add(x.id));
    const want = onlyKey === undefined || onlyKey === g.key;

    // Can this game be recalculated?
    let ok = want;
    const ms = g.rows.map(row => {
      const s = stOf(row.player_id + "|" + row.mode);
      const meta = row.stats_after && row.stats_after._game;
      const d = ghDelta(row, prevOf.get(row.id));
      const won = d.games_won > 0;
      let pos = meta && meta.position ? Number(meta.position) : null;
      if (pos === null) pos = g.mode === "duo" ? (won ? 1 : 2) : (won ? 1 : null);
      const b = s.dirty && s.state ? { ...s.state } : (row.stats_before ? ghClean(row.stats_before) : null);
      if (!b || !row.stats_after || pos === null || s.frozen || !playerList.find(x => x.id === row.player_id)) ok = false;
      return { row, s, meta, d, pos, b };
    });

    if (ok) {
      recomputed++;
      const mult = ms.map(m => m.meta && Number(m.meta.mult) > 0 ? Number(m.meta.mult) : 1).find(x => x !== 1) || 1;
      const inp = ms.map(m => ({
        perf: m.meta ? n0(m.meta.perfect) : n0(m.d.perfect_predictions),
        imp: m.meta ? n0(m.meta.imperfect) : n0(m.d.imperfect_predictions),
        pts: m.meta ? n0(m.meta.points) : n0(m.d.career_points),
      }));
      const res = eloChanges(ms.map((m, i) => ({
        elo: ghElo(m.b), wins: n0(m.b.games_won), streak: n0(m.b.game_streak), lossStreak: n0(m.b.game_loss_streak),
        pos: m.pos, ...inp[i],
      })), g.mode, mult);

      const who = [];
      ms.forEach((m, i) => {
        const change = res[i].change;
        const won = m.pos === 1;
        const d = {
          games_won: won ? 1 : 0, games_lost: won ? 0 : 1,
          gross_elo_earned: Math.max(change, 0), gross_elo_lost: Math.max(-change, 0),
          perfect_predictions: inp[i].perf, imperfect_predictions: inp[i].imp, career_points: inp[i].pts,
        };
        const a = ghStep(m.b, d);
        const newMeta = { position: m.pos, perfect: inp[i].perf, imperfect: inp[i].imp, points: inp[i].pts, mult };
        const oldBefore = m.row.stats_before ? ghElo(m.row.stats_before) : 0;
        const oldChange = n0(m.row.elo) - oldBefore;
        const newChange = ghElo(a) - ghElo(m.b);
        if (oldChange !== newChange) who.push({ id: m.row.player_id, from: oldChange, to: newChange });

        const sameAfter = ghSameStats(a, m.row.stats_after);
        const same = sameAfter && ghSameStats(m.b, m.row.stats_before) && ghSameMeta(newMeta, m.meta) && n0(m.row.elo) === ghElo(a);
        if (!same) patches.set(m.row.id, { id: m.row.id, elo: ghElo(a), games_won: a.games_won, games_lost: a.games_lost, stats_before: m.b, stats_after: { ...a, _game: newMeta } });
        m.s.state = a;
        m.s.dirty = !sameAfter;
      });
      if (who.length) report.push({ key: g.key, who });
      continue;
    }

    if (want) skipped++;
    // Not recalculated: keep this game as it was (but if an earlier game of the player changed, shift it on top of that)
    for (const m of ms) {
      const s = m.s;
      if (!s.dirty) {
        if (m.row.stats_after) s.state = ghClean(m.row.stats_after); else s.frozen = true;
        continue;
      }
      if (s.frozen || !s.state) continue;
      const b = { ...s.state };
      const a = ghStep(b, m.d);
      const gm = m.row.stats_after && m.row.stats_after._game;
      patches.set(m.row.id, { id: m.row.id, elo: ghElo(a), games_won: a.games_won, games_lost: a.games_lost, stats_before: b, stats_after: gm ? { ...a, _game: gm } : a });
      s.state = a;
    }
  }

  // Players whose totals changed
  const writes = [];
  for (const [k, s] of st) {
    if (!s.dirty || !s.state) continue;
    const [id, mode] = k.split("|");
    const p = playerList.find(x => x.id === id);
    if (!p) continue;
    if (!ghSameStats(s.state, ghStats(p, mode))) writes.push({ id, mode, stats: s.state });
  }
  return { patches: [...patches.values()], writes, report, recomputed, skipped };
}

async function gtLoadAllRows() {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await db.from("elo_history").select(GH_COLS)
      .order("played_at", { ascending: true }).order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
    from += 1000;
  }
  return rows;
}

// Runs the refresh and saves it. Returns the plan (so the caller can show what changed).
async function gtRunRefresh(onlyKey) {
  const rows = await gtLoadAllRows();
  const plan = gtPlanRefresh(rows, players, onlyKey);

  for (let i = 0; i < plan.patches.length; i += 300) {
    const res = await db.rpc("delete_game_entries", { p_password: adminPassword, p_delete_ids: [], p_patch: plan.patches.slice(i, i + 300) });
    if (res.error) throw res.error;
  }
  for (const w of plan.writes) {
    const p = players.find(x => x.id === w.id);
    const res = await ghWriteStats(p, w.mode, w.stats);
    if (res.error) {
      await loadPlayers();
      throw new Error("The games were updated in the history, but " + p.display_name + "'s totals could not be saved (" + res.error.message + "). Press Refresh again to retry.");
    }
  }
  lcCache.clear();
  await loadPlayers();
  gtLoaded = false;
  await gtLoad();
  return plan;
}

const gtNameOf = (id) => (players.find(x => x.id === id) || {}).display_name || ("Player #" + id);
const gtSummary = (plan) => {
  const n = plan.report.length;
  let t = n === 0
    ? "Everything already matches the current Elo formula. Nothing changed."
    : "Refreshed " + plan.recomputed + " game" + (plan.recomputed === 1 ? "" : "s") + ": " + n + " had different Elo with the current formula. Stats, rankings and the line chart are updated.";
  if (plan.skipped) t += " " + plan.skipped + " old game" + (plan.skipped === 1 ? " was" : "s were") + " skipped (no detailed history saved, so it can't be recalculated).";
  return t;
};

async function gtRefreshAll() {
  if (!confirm("Recalculate EVERY game with the current Elo formula, in order, and update all players' Elo, stats, rankings and the line chart?\n\nElo Changes that you typed by hand in Edit Game will be replaced by the formula's result. This can't be reversed.")) return;
  gtStatus = "Refreshing all games… this can take a moment.";
  gtBusy = true;
  gtRender();
  try {
    const plan = await gtRunRefresh();
    gtStatus = gtSummary(plan);
  } catch (e) {
    gtStatus = "Refresh failed: " + (e.message || e);
  }
  gtBusy = false;
  gtRender();
}

async function gtRefreshOne() {
  const g = gtCur;
  if (!confirm("Recalculate Game Number #" + g.number + " with the current Elo formula?\n\nAn Elo Change typed by hand in Edit Game is replaced by the formula's result. The players' later games keep their own Elo changes (use Refresh All Games on the Game History page to recalculate everything in order).")) return;
  $("gameErr").textContent = "";
  const btn = $("gtRefreshBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Refreshing…"; }
  try {
    const plan = await gtRunRefresh(g.key);
    const again = gtGames.find(x => x.key === g.key);
    if (again) { gtCur = again; gtEd = null; gtShowView(); }
    const rep = plan.report.find(x => x.key === g.key);
    $("gameMsg").textContent = plan.skipped
      ? "This game can't be recalculated (it was saved before detailed history existed, or a player no longer exists)."
      : rep
        ? "Refreshed. " + rep.who.map(w => gtNameOf(w.id) + " " + ghSigned(w.from) + " → " + ghSigned(w.to)).join(", ") + "."
        : "Already matches the current Elo formula. Nothing changed.";
  } catch (e) {
    $("gameErr").textContent = "Refresh failed: " + (e.message || e);
    if (btn) { btn.disabled = false; btn.textContent = "Refresh Game"; }
  }
}

$("gameModal").addEventListener("mousedown", (e) => { if (e.target === $("gameModal") && !gtEd) gtClose(); });
