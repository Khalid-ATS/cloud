const GH_ADD = ["games_won", "games_lost", "gross_elo_earned", "gross_elo_lost", "perfect_predictions", "imperfect_predictions", "career_points"];
const GH_COLS = "id,player_id,mode,elo,games_won,games_lost,source,played_at,game_id,stats_before,stats_after";
let ghToken = 0;

function ghNewId() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    return (c === "x" ? r : (r & 3) | 8).toString(16);
  });
}

function ghStats(p, mode) {
  const v = forMode(p, mode);
  const o = {};
  for (const k of [...STAT_KEYS, ...LOSS_KEYS]) o[k] = n0(v[k]);
  return o;
}

function ghSnapshot(ids, mode) {
  const out = {};
  for (const id of ids) {
    const p = players.find(x => x.id === id);
    if (p) out[id] = ghStats(p, mode);
  }
  return out;
}

function ghDelta(row, prev) {
  const d = {};
  for (const k of GH_ADD) d[k] = 0;
  if (row.stats_before && row.stats_after) {
    for (const k of GH_ADD) d[k] = n0(row.stats_after[k]) - n0(row.stats_before[k]);
    return d;
  }
  if (!prev) return d;
  const dElo = row.elo - prev.elo;
  if (dElo > 0) d.gross_elo_earned = dElo;
  else d.gross_elo_lost = Math.abs(dElo);
  d.games_won = row.games_won - prev.games_won;
  d.games_lost = row.games_lost - prev.games_lost;
  return d;
}

const ghClean = (s) => { const o = { ...s }; delete o._game; return o; };

function ghStep(b, d) {
  const a = { ...b };
  for (const k of GH_ADD) a[k] = Math.max(n0(b[k]) + d[k], 0);
  a.game_streak = d.games_won > 0 ? n0(b.game_streak) + 1 : 0;
  a.game_best_streak = Math.max(n0(b.game_best_streak), a.game_streak);
  if ("game_loss_streak" in b) {
    a.game_loss_streak = d.games_lost > 0 ? n0(b.game_loss_streak) + 1 : 0;
    a.game_best_loss_streak = Math.max(n0(b.game_best_loss_streak), a.game_loss_streak);
  }
  a.gross_elo_lost = Math.min(a.gross_elo_lost, Math.max(a.gross_elo_earned, n0(b.gross_elo_lost)));
  a.peak_elo = Math.max(n0(b.peak_elo), eloOf(a));
  a.highest_single_game_points = Math.max(n0(b.highest_single_game_points), d.career_points);
  return a;
}

function ghReplay(state, rows, idx, patches) {
  rows.slice(idx + 1).forEach((l, j) => {
    if (l.source === "admin" && l.stats_after) { state = ghClean(l.stats_after); return; }
    const d = ghDelta(l, rows[idx + j]);
    const b = { ...state };
    const a = ghStep(b, d);
    const gm = l.stats_after && l.stats_after._game;
    patches.push({ id: l.id, elo: eloOf(a), games_won: a.games_won, games_lost: a.games_lost, stats_before: b, stats_after: gm ? { ...a, _game: gm } : a });
    state = a;
  });
  return state;
}

function ghPlan(current, rows, targetId) {
  const idx = rows.findIndex(r => r.id === targetId);
  const t = rows[idx];
  const later = rows.slice(idx + 1);
  const patches = [];

  if (t.stats_before) {
    const state = ghReplay(ghClean(t.stats_before), rows, idx, patches);
    return { finalStats: state, patches, exact: true };
  }

  const prev = rows[idx - 1];
  const d = ghDelta(t, prev);
  const dElo = prev ? t.elo - prev.elo : 0;
  const finalStats = { ...current };
  for (const k of GH_ADD) finalStats[k] = Math.max(n0(current[k]) - d[k], 0);
  for (const l of later) {
    const p = { id: l.id, elo: Math.max(l.elo - dElo, 0), games_won: Math.max(l.games_won - d.games_won, 0), games_lost: Math.max(l.games_lost - d.games_lost, 0) };
    if (l.stats_before && l.stats_after) {
      p.stats_before = { ...l.stats_before };
      p.stats_after = { ...l.stats_after };
      for (const k of GH_ADD) {
        p.stats_before[k] = Math.max(n0(l.stats_before[k]) - d[k], 0);
        p.stats_after[k] = Math.max(n0(l.stats_after[k]) - d[k], 0);
      }
    }
    patches.push(p);
  }
  return { finalStats, patches, exact: false };
}

function ghEditPlan(rows, targetId, newDelta, meta) {
  const idx = rows.findIndex(r => r.id === targetId);
  const t = rows[idx];
  if (!t || !t.stats_before) throw new Error("This game has no detailed history, so it can't be edited.");
  const patches = [];
  const b = ghClean(t.stats_before);
  const a = ghStep(b, newDelta);
  patches.push({ id: t.id, elo: eloOf(a), games_won: a.games_won, games_lost: a.games_lost, stats_before: b, stats_after: { ...a, _game: meta } });
  const finalStats = ghReplay(a, rows, idx, patches);
  return { finalStats, patches };
}

async function ghFetchPages(makeQuery) {
  const rows = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await makeQuery().range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) return rows;
  }
}

const ghBaseQuery = () => db.from("elo_history").select(GH_COLS)
  .order("played_at", { ascending: true }).order("id", { ascending: true });
const ghAllRows = () => ghFetchPages(ghBaseQuery);
const ghChain = (playerId, mode) => ghFetchPages(() => ghBaseQuery().eq("player_id", playerId).eq("mode", mode));

async function ghMembers(row) {
  if (!row.game_id) return [row];
  const { data, error } = await db.from("elo_history").select(GH_COLS).eq("game_id", row.game_id);
  if (error) throw error;
  return data;
}

async function ghWriteStats(p, mode, stats) {
  const nums = {};
  for (const k of STAT_KEYS) nums[k] = n0(stats[k]);
  const res = await ghWriteMain(p, mode, nums);
  if (res.error || !("game_loss_streak" in stats)) return res;
  return db.rpc("set_loss_streaks", {
    p_password: adminPassword,
    p_rows: [{ player_id: p.id, mode, game_loss_streak: n0(stats.game_loss_streak), game_best_loss_streak: n0(stats.game_best_loss_streak) }],
  });
}

async function ghWriteMain(p, mode, nums) {
  if (mode === "duo") {
    return db.rpc("admin_save_duo_stats", { p_password: adminPassword, p_id: p.id, p_data: nums });
  }
  return db.rpc("admin_save_player", {
    p_password: adminPassword,
    p_old_id: p.id,
    p_data: {
      id: p.id,
      display_name: p.display_name,
      username: p.username,
      about: p.about || "",
      avatar_url: p.avatar_url || "",
      badges: sortBadges(p.badges),
      ...nums,
    },
  });
}

async function ghDeleteGame(row) {
  const members = await ghMembers(row);
  const patches = [];
  const ids = [];
  const writes = [];
  for (const m of members) {
    const p = players.find(x => x.id === m.player_id);
    const chain = await ghChain(m.player_id, m.mode);
    ids.push(m.id);
    if (!p) continue;
    const plan = ghPlan(ghStats(p, m.mode), chain, m.id);
    patches.push(...plan.patches);
    writes.push({ p, mode: m.mode, stats: plan.finalStats });
  }

  const del = await db.rpc("delete_game_entries", { p_password: adminPassword, p_delete_ids: ids, p_patch: patches });
  if (del.error) throw del.error;

  for (const w of writes) {
    const res = await ghWriteStats(w.p, w.mode, w.stats);
    if (res.error) {
      await loadPlayers();
      throw new Error("The game was removed from the history, but " + w.p.display_name + "'s numbers could not be updated (" + res.error.message + "). Fix their numbers by hand in Update Info.");
    }
  }
  lcCache.clear();
  if (typeof gtInvalidate === "function") gtInvalidate();
  await loadPlayers();
}

const GH_ALLKEYS = [...STAT_KEYS, ...LOSS_KEYS];
const ghSameStats = (a, b) => !!a && !!b && GH_ALLKEYS.every(k => n0(a[k]) === n0(b[k]));
const ghSameMeta = (a, b) => !!a && !!b && ["position", "perfect", "imperfect", "points", "mult"].every(k => Number(a[k]) === Number(b[k]));

function ghPlanRefresh(rows, playerList, onlyKey) {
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

  const st = new Map();
  const stOf = (k) => { if (!st.has(k)) st.set(k, { state: null, dirty: false, frozen: false }); return st.get(k); };
  const patches = new Map();
  const report = [];
  const done = new Set();
  let recomputed = 0, skipped = 0;

  for (const r of rows) {
    if (done.has(r.id)) continue;
    if (r.source !== "game") {
      const s = stOf(r.player_id + "|" + r.mode);
      if (r.stats_after) { s.state = ghClean(r.stats_after); s.dirty = false; s.frozen = false; }
      continue;
    }
    const g = groups.get(r.game_id || (r.mode + "|" + r.played_at));
    g.rows.forEach(x => done.add(x.id));
    const want = onlyKey === undefined || onlyKey === g.key;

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
    const res = eloChanges(ms.map((m, i) => entryOf(m.b, m.pos, inp[i].perf, inp[i].imp, inp[i].pts)), g.mode, mult);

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
        const oldBefore = m.row.stats_before ? eloOf(m.row.stats_before) : 0;
        const oldChange = n0(m.row.elo) - oldBefore;
        const newChange = eloOf(a) - eloOf(m.b);
        if (oldChange !== newChange) who.push({ id: m.row.player_id, from: oldChange, to: newChange });

        const sameAfter = ghSameStats(a, m.row.stats_after);
        const same = sameAfter && ghSameStats(m.b, m.row.stats_before) && ghSameMeta(newMeta, m.meta) && n0(m.row.elo) === eloOf(a);
        if (!same) patches.set(m.row.id, { id: m.row.id, elo: eloOf(a), games_won: a.games_won, games_lost: a.games_lost, stats_before: m.b, stats_after: { ...a, _game: newMeta } });
        m.s.state = a;
        m.s.dirty = !sameAfter;
      });
      if (who.length) report.push({ key: g.key, who });
      continue;
    }

    if (want) skipped++;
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
      patches.set(m.row.id, { id: m.row.id, elo: eloOf(a), games_won: a.games_won, games_lost: a.games_lost, stats_before: b, stats_after: gm ? { ...a, _game: gm } : a });
      s.state = a;
    }
  }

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

async function ghRefresh(onlyKey) {
  const rows = await ghAllRows();
  const plan = ghPlanRefresh(rows, players, onlyKey);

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
  if (typeof gtInvalidate === "function") gtInvalidate();
  await loadPlayers();
  return plan;
}

const GH_DATE = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dubai", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });

async function renderGameHistory() {
  const box = $("gameHistory");
  if (!box) return;
  box.innerHTML = "";
  if (selectedId === null) return;

  const id = selectedId, mode = editMode;
  const token = ++ghToken;

  const title = document.createElement("div");
  title.className = "about-title";
  title.textContent = "Game History (" + modeLabel(mode) + ")";
  const list = document.createElement("div");
  list.className = "gh-list";
  list.innerHTML = `<div class="note">Loading…</div>`;
  box.append(title, list);

  let chain;
  try { chain = await ghChain(id, mode); }
  catch (e) { if (token === ghToken) list.innerHTML = `<div class="note">Could not load the history: ${e.message}</div>`; return; }
  if (token !== ghToken) return;

  const games = [];
  chain.forEach((r, i) => { if (r.source === "game") games.push({ r, prev: chain[i - 1] }); });
  games.reverse();
  if (!games.length) { list.innerHTML = `<div class="note">No saved games for this player in ${modeLabel(mode)} yet.</div>`; return; }

  const frag = document.createDocumentFragment();
  for (const { r, prev } of games.slice(0, 100)) {
    const d = ghDelta(r, prev);
    const eloChange = prev ? r.elo - prev.elo : 0;
    const row = document.createElement("div");
    row.className = "gh-row";

    const when = document.createElement("div");
    when.className = "gh-when";
    when.textContent = GH_DATE.format(Date.parse(r.played_at));

    const what = document.createElement("div");
    what.className = "gh-what";
    what.textContent = (d.games_won > 0 ? "Win" : "Loss") + "  ·  " + signedFmt(eloChange) + " Elo";
    if (!r.stats_before) what.title = "Older entry: only Elo and wins/losses are undone when you delete it.";

    const del = document.createElement("button");
    del.type = "button";
    del.className = "btn danger gh-del";
    del.textContent = "Delete";
    del.onclick = async () => {
      del.disabled = true;
      $("formError").textContent = "";
      try {
        const members = await ghMembers(r);
        const names = members.map(m => (players.find(x => x.id === m.player_id) || {}).display_name || m.player_id);
        const who = names.length > 1 ? "This game will be removed for everyone in it: " + names.join(", ") + "." : "This game will be removed.";
        const old = r.stats_before ? "" : " (Older entry: only Elo and wins/losses can be undone.)";
        if (!confirm(who + " The Elo and stats from it are undone and this can't be reversed. Anything you typed but did not save in this form is lost." + old)) { del.disabled = false; return; }
        await ghDeleteGame(r);
        selectPlayer(id);
        $("formNote").textContent = "Game deleted and its stats undone.";
      } catch (e) {
        $("formError").textContent = "Delete failed: " + (e.message || e);
        del.disabled = false;
      }
    };
    row.append(when, what, del);
    frag.append(row);
  }
  list.replaceChildren(frag);
}
