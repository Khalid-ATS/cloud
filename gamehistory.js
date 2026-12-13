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

const ghElo = (s) => Math.max(n0(s.gross_elo_earned) - n0(s.gross_elo_lost), 0);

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

// Applies one game's change (d) to a "before" stats object and returns the "after" stats.
function ghStep(b, d) {
  const a = { ...b };
  for (const k of GH_ADD) a[k] = Math.max(n0(b[k]) + d[k], 0);
  a.game_streak = d.games_won > 0 ? n0(b.game_streak) + 1 : 0;
  a.game_best_streak = Math.max(n0(b.game_best_streak), a.game_streak);
  if ("game_loss_streak" in b) {
    a.game_loss_streak = d.games_lost > 0 ? n0(b.game_loss_streak) + 1 : 0;
    a.game_best_loss_streak = Math.max(n0(b.game_best_loss_streak), a.game_loss_streak);
  }
  a.peak_elo = Math.max(n0(b.peak_elo), ghElo(a));
  a.highest_single_game_points = Math.max(n0(b.highest_single_game_points), d.career_points);
  return a;
}

// Plays every row after `idx` forward again from `state`, pushing the fixed-up rows into `patches`.
function ghReplay(state, rows, idx, patches) {
  rows.slice(idx + 1).forEach((l, j) => {
    if (l.source === "admin" && l.stats_after) { state = ghClean(l.stats_after); return; }
    const d = ghDelta(l, rows[idx + j]);
    const b = { ...state };
    const a = ghStep(b, d);
    const gm = l.stats_after && l.stats_after._game;
    patches.push({ id: l.id, elo: ghElo(a), games_won: a.games_won, games_lost: a.games_lost, stats_before: b, stats_after: gm ? { ...a, _game: gm } : a });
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

// Re-does one game with new numbers (newDelta) and replays all the player's later games on top of it.
// Returns the fixed-up rows (the edited game first) and the player's new current stats.
function ghEditPlan(rows, targetId, newDelta, meta) {
  const idx = rows.findIndex(r => r.id === targetId);
  const t = rows[idx];
  if (!t || !t.stats_before) throw new Error("This game has no detailed history, so it can't be edited.");
  const patches = [];
  const b = ghClean(t.stats_before);
  const a = ghStep(b, newDelta);
  patches.push({ id: t.id, elo: ghElo(a), games_won: a.games_won, games_lost: a.games_lost, stats_before: b, stats_after: { ...a, _game: meta } });
  const finalStats = ghReplay(a, rows, idx, patches);
  return { finalStats, patches };
}

// The Elo formula (same as Update Elo) as a plain function, so editing a game can re-use it.
// entries: [{ elo, wins, streak, lossStreak, pos, perf, imp, pts }]  (elo/wins/streaks = values BEFORE the game)
// In Duos, pos 1 = won team, pos 2 = lost team.
function ghCalcGame(entries, mode, mult) {
  return entries.map((r) => {
    let base, opponentAdjustment, opponentMultiplier, total;

    if (mode === "duo") {
      const won = r.pos === 1;
      const opp = entries.filter(o => (o.pos === 1) !== won).map(o => o.elo).sort((x, y) => y - x);
      const high = opp[0] ?? 0, low = opp[1] ?? 0;
      const duoValue = (high + (r.elo > low ? -low : low)) / 2;
      opponentMultiplier = opponentScaleOf(opp);
      opponentAdjustment = (won ? 1 : -1) * duoValue * opponentMultiplier;
      base = won ? DUO_BASE_WIN : -DUO_BASE_LOSS;
      total = base + opponentAdjustment;
      total = won ? Math.max(total, 0) : Math.min(total, 0);
    } else {
      const others = entries.filter(o => o !== r);
      const sorted = [...others].sort((x, y) => y.elo - x.elo);
      const highest = sorted[0]?.elo ?? r.elo;
      const int_1 = Math.abs(highest - r.elo);
      const anchor = (highest + r.elo + int_1) / 3;
      const remaining = sorted.slice(1);
      const remAvg = remaining.length ? remaining.reduce((s, o) => s + o.elo, 0) / remaining.length : 0;
      const above = remaining.length > 0 && remaining.every(o => r.elo > o.elo);
      const oppValue = above ? anchor - remAvg : anchor + remAvg;
      opponentMultiplier = opponentScaleOf(remaining.map(o => o.elo));
      opponentAdjustment = (r.pos === 1 ? 1 : -1) * oppValue * opponentMultiplier;
      base = POS_BASE[r.pos];
      total = base + opponentAdjustment;
    }

    if (r.wins === 0) total *= ZERO_MULT[r.pos];

    const perfM = predMultOf(r.perf);
    const impM = predMultOf(r.imp);
    const gaining = total > 0;
    const losing = total < 0;
    if (gaining) total = total * perfM / impM;
    else if (losing) total = total / perfM * impM;

    const streakCount = Math.max(0, r.streak, r.lossStreak);
    const streakMult = gaining ? (10 + streakCount) / 10 : 1;
    const ptsMult = pointsMultOf(r.pts);
    const rankMult = total > 0 ? Math.max(RANK_MIN_MULT, 1 - rankIndexOf(r.elo) * RANK_DECAY) : 1;

    total *= streakMult * ptsMult * rankMult * mult;

    if (mode !== "duo") {
      const gapMult = pointsGapMultOf(entries, r);
      if (gapMult !== 1) total = total > 0 ? total * gapMult : total < 0 ? total / gapMult : total;
    }

    let change = Math.round(total) || 0;
    if (change < 0) change = -Math.min(-change, r.elo);
    return change;
  });
}

async function ghChain(playerId, mode) {
  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await db.from("elo_history").select(GH_COLS)
      .eq("player_id", playerId).eq("mode", mode)
      .order("played_at", { ascending: true }).order("id", { ascending: true })
      .range(from, from + 999);
    if (error) throw error;
    rows.push(...data);
    if (data.length < 1000) break;
    from += 1000;
  }
  return rows;
}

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

const GH_DATE = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dubai", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
const ghSigned = (x) => (x > 0 ? "+" : "") + fmt(x);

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
    what.textContent = (d.games_won > 0 ? "Win" : "Loss") + "  ·  " + ghSigned(eloChange) + " Elo";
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
