const LC_TZ = "Asia/Dubai";
const LC_ELO = "#38b6ff";
const LC_WON = "#2fb34e";
const LC_PAD = { l: 60, r: 60, t: 14, b: 46 };
const LC_EDGE = 26;

const lcFmt = (o) => new Intl.DateTimeFormat("en-US", { timeZone: LC_TZ, ...o });
const LC_F = {
  full: lcFmt({ weekday: "long", year: "numeric", month: "long", day: "numeric" }),
  time: lcFmt({ hour: "numeric", minute: "2-digit" }),
  hour: lcFmt({ month: "short", day: "numeric", hour: "numeric" }),
  day: lcFmt({ month: "short", day: "numeric" }),
  month: lcFmt({ month: "short", year: "numeric" }),
  last: lcFmt({ month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }),
};

const LC_ICONS = {
  elo: `<svg viewBox="0 0 24 24"><path d="M3 3v18h18"/><path d="M7 15l4-5 3 3 5-7"/></svg>`,
  rank: `<svg viewBox="0 0 24 24"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>`,
  streak: `<svg viewBox="0 0 24 24"><path d="M3 17l5-6 4 4 8-9"/><path d="M16 6h4v4"/></svg>`,
  won: `<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>`,
};

let lcMode = "solo";
let lcId = null;
let lcData = null;
let lcStatus = "idle";
let lcErr = "";
let lcToken = 0;
let lcHover = -1;
let lcV0 = 0, lcV1 = 0;
const lcCache = new Map();
let lcNavDrag = null;
let lcPan = null;

const lcPlayer = () => players.find(p => p.id === lcId) || null;
const lcView = (p) => forMode(p, lcMode);
const lcGames = (v) => n0(v.games_won) + n0(v.games_lost);
const lcSigned = (x) => (x > 0 ? "+" : "") + fmt(x);

async function logHistory(ids, modes, source, extra) {
  const rows = [];
  for (const id of ids) {
    const p = players.find(x => x.id === id);
    if (!p) continue;
    for (const m of modes) {
      const v = forMode(p, m);
      const row = {
        player_id: p.id,
        mode: m,
        elo: eloOf(v),
        games_won: n0(v.games_won),
        games_lost: n0(v.games_lost),
        source,
        stats_after: ghStats(p, m),
      };
      if (extra && extra.gameId) row.game_id = extra.gameId;
      if (extra && extra.before && extra.before[id]) row.stats_before = extra.before[id];
      if (extra && extra.meta && extra.meta[id]) row.stats_after = { ...row.stats_after, _game: extra.meta[id] };
      rows.push(row);
    }
  }
  if (!rows.length) return;
  const { error } = await db.rpc("log_elo_history", { p_password: adminPassword, p_rows: rows });
  if (error) {
    console.error(error);
    alert("Saved, but the chart history could not be saved: " + error.message);
    return;
  }
  lcCache.clear();
  if (typeof gtInvalidate === "function") gtInvalidate();
  if (lcId) lcLoad();
}

async function lcLoad() {
  const token = ++lcToken;
  if (!lcId) { lcStatus = "idle"; lcData = null; lcDrawAll(); lcRenderInfo(); return; }
  const key = lcId + "|" + lcMode;
  if (lcCache.has(key)) { lcApply(lcCache.get(key)); return; }

  lcStatus = "loading";
  lcData = null;
  lcDrawAll();

  const rows = [];
  let from = 0;
  while (true) {
    const { data, error } = await db.from("elo_history")
      .select("elo,games_won,games_lost,source,played_at")
      .eq("player_id", lcId).eq("mode", lcMode)
      .order("played_at", { ascending: true }).order("id", { ascending: true })
      .range(from, from + 999);
    if (token !== lcToken) return;
    if (error) { lcStatus = "error"; lcErr = error.message; lcDrawAll(); return; }
    rows.push(...data);
    if (data.length < 1000) break;
    from += 1000;
  }

  let lastGame = null;
  const pts = [];
  for (const r of rows) {
    const pt = { t: Date.parse(r.played_at), elo: n0(r.elo), won: n0(r.games_won), lost: n0(r.games_lost) };
    if (r.source === "game") lastGame = pt.t;
    const prev = pts[pts.length - 1];
    if (!prev || prev.elo !== pt.elo || prev.won !== pt.won || prev.lost !== pt.lost) pts.push(pt);
  }
  const data = { pts, lastGame, empty: pts.length === 0 };
  lcCache.set(key, data);
  lcApply(data);
}

function lcApply(data) {
  lcData = data;
  lcStatus = "ready";
  lcHover = -1;
  if (data.pts.length) {
    data.d0 = data.pts.length === 1 ? -1 : 0;
    data.d1 = data.pts.length === 1 ? 1 : data.pts.length - 1;
    lcV0 = data.d0; lcV1 = data.d1;
  }
  lcDrawAll();
  lcRenderInfo();
}

function lcSelect(id) {
  lcId = id;
  lcData = null;
  lcHover = -1;
  renderChartPage();
  lcLoad();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function lcSetMode(m) {
  lcMode = m;
  lcData = null;
  lcHover = -1;
  renderChartPage();
  lcLoad();
}

function lcRankOf(p) {
  const list = players.map(x => ({ x, elo: eloOf(forMode(x, lcMode)) }));
  list.sort((a, b) => b.elo - a.elo || byId(a.x, b.x));
  return list.findIndex(e => e.x.id === p.id) + 1;
}

function lcStat(icon, label, value) {
  return `<div class="lc-stat">${LC_ICONS[icon]}<div><small>${label}</small><b>${value}</b></div></div>`;
}

function lcRenderHead() {
  const p = lcPlayer();
  const name = $("lcName");
  name.disabled = !p;
  name.textContent = p ? p.display_name : "Display Name";
  if (p) {
    const ext = document.createElement("span");
    ext.className = "lc-ext";
    ext.innerHTML = `<svg viewBox="0 0 24 24"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`;
    name.append(ext);
  }
  $("lcSub").textContent = p ? tagFor(p) : "Player Profile";

  const pfp = $("lcPfp");
  pfp.innerHTML = "";
  if (!p) pfp.textContent = "?";
  else if (p.avatar_url) {
    const img = document.createElement("img");
    img.src = p.avatar_url; img.alt = "";
    pfp.append(img);
  } else pfp.textContent = (p.display_name[0] || "?").toUpperCase();
}

function lcRenderStats() {
  const p = lcPlayer();
  const dash = "—";
  let elo = dash, won = dash, rank = dash, streak = dash;
  if (p) {
    const v = lcView(p);
    elo = fmt(eloOf(v));
    won = fmt(n0(v.games_won));
    rank = "#" + lcRankOf(p);
    streak = fmt(n0(v.game_best_streak));
  }
  $("lcStats").innerHTML =
    lcStat("elo", "Elo", elo) + lcStat("rank", "Rank", rank) +
    lcStat("won", "Games Won", won) + lcStat("streak", "Peak Win Streak", streak);
}

function lcRenderInfo() {
  const p = lcPlayer();
  const dash = "—";
  let last = dash, played = dash, peak = dash, avg = dash;
  if (p) {
    const v = lcView(p);
    played = fmt(lcGames(v));
    peak = fmt(n0(v.peak_elo));
    const row = statSections(v).Elo.find(r => r[0] === "Average Elo Change Per Game");
    avg = row ? row[1] : dash;
    if (lcData && lcData.lastGame) last = LC_F.last.format(lcData.lastGame);
    else if (lcData) last = "No games yet";
  }
  $("lcLast").textContent = last;
  $("lcPlayed").textContent = played;
  $("lcPeak").textContent = peak;
  $("lcAvg").textContent = avg;
}

function lcRenderBadges() {
  const p = lcPlayer();
  const box = $("lcBadges");
  if (!p) { box.innerHTML = `<span class="lc-muted">Select a player to see their badges.</span>`; return; }
  const html = mainBadges(p.badges).map(k => chipHtml(k)).join("") + seasonalHtml(p);
  box.innerHTML = html || `<span class="lc-muted">No badges yet.</span>`;
}

function lcRenderPicker() {
  const q = $("search").value.trim().toLowerCase();
  const list = players
    .map(p => ({ p, elo: eloOf(lcView(p)) }))
    .sort((a, b) => b.elo - a.elo || byId(a.p, b.p))
    .filter(({ p }) =>
      p.display_name.toLowerCase().includes(q) ||
      p.username.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q) ||
      tagFor(p).toLowerCase().includes(q));

  const box = $("lcPicker");
  if (!list.length) { box.innerHTML = `<div class="lc-muted">No players found.</div>`; return; }
  const frag = document.createDocumentFragment();
  for (const { p, elo } of list) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "lc-pcard" + (p.id === lcId ? " on" : "");
    b.onclick = () => lcSelect(p.id);
    const info = document.createElement("div");
    info.className = "lc-pinfo";
    const nm = document.createElement("div");
    nm.className = "lc-pname";
    nm.textContent = p.display_name;
    const sub = document.createElement("div");
    sub.className = "lc-psub";
    sub.textContent = "Elo " + fmt(elo);
    info.append(nm, sub);
    b.append(makeAvatar(p), info);
    frag.append(b);
  }
  box.replaceChildren(frag);
}

function renderChartPage() {
  lcRenderHead();
  lcRenderStats();
  lcRenderInfo();
  lcRenderBadges();
  lcRenderPicker();
  buildModeSeg($("lcSeg"), lcMode, lcSetMode);
  lcDrawAll();
}

function chartShown() {
  renderChartPage();
}

/* ---------- Chart drawing ---------- */
function lcSetup(c) {
  const dpr = window.devicePixelRatio || 1;
  const w = c.clientWidth, h = c.clientHeight;
  if (!w || !h) return null;
  if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
    c.width = Math.round(w * dpr);
    c.height = Math.round(h * dpr);
  }
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  return { ctx, w, h };
}

function lcNice(max, whole) {
  const raw = Math.max(max, 1) / 4;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const n = whole ? (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) : (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10);
  const s = n * p;
  return whole ? Math.max(1, s) : s;
}

const lcInner = (w) => w - LC_PAD.l - LC_PAD.r - 2 * LC_EDGE;
const lcX = (i, w) => LC_PAD.l + LC_EDGE + (i - lcV0) / (lcV1 - lcV0) * lcInner(w);
const lcMinWin = () => Math.min(lcData.d1 - lcData.d0, 2);
const lcReady = () => lcStatus === "ready" && lcData && lcData.pts.length > 0;

function lcClampView() {
  const { d0, d1 } = lcData;
  const w = Math.min(lcV1 - lcV0, d1 - d0);
  if (lcV0 < d0) lcV0 = d0;
  lcV1 = lcV0 + w;
  if (lcV1 > d1) { lcV1 = d1; lcV0 = d1 - w; }
}

function lcPath(ctx, pts, key, X, Y) {
  ctx.beginPath();
  pts.forEach((p, i) => {
    if (i) ctx.lineTo(X(i), Y(p[key]));
    else ctx.moveTo(X(i), Y(p[key]));
  });
}

function lcDrawMain() {
  const c = $("lcMain");
  const s = lcSetup(c);
  if (!s) return;
  const { ctx, w, h } = s;
  const L = LC_PAD.l, R = w - LC_PAD.r, T = LC_PAD.t, B = h - LC_PAD.b;
  const pw = R - L, ph = B - T;

  ctx.font = "12px system-ui, sans-serif";
  ctx.textBaseline = "middle";

  const ready = lcReady();
  let eTop = 4, wTop = 4, eStep = 1, wStep = 1;

  if (ready) {
    let eMax = 1, wMax = 1;
    lcData.pts.forEach((p, i) => {
      if (i >= lcV0 - 1 && i <= lcV1 + 1) { eMax = Math.max(eMax, p.elo); wMax = Math.max(wMax, p.won); }
    });
    eStep = lcNice(eMax, false); wStep = lcNice(wMax, true);
    eTop = eStep * 4; wTop = wStep * 4;
  }

  ctx.strokeStyle = "#2a2a31";
  ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const y = Math.round(B - ph * i / 4) + 0.5;
    ctx.beginPath(); ctx.moveTo(L, y); ctx.lineTo(R, y); ctx.stroke();
    ctx.textAlign = "right"; ctx.fillStyle = LC_ELO;
    ctx.fillText(fmt(eStep * i), L - 8, y);
    ctx.textAlign = "left"; ctx.fillStyle = LC_WON;
    ctx.fillText(fmt(wStep * i), R + 8, y);
  }

  ctx.textAlign = "center";
  if (!ready) {
    ctx.fillStyle = "#8b8b95";
    const msg = lcStatus === "loading" ? "Loading chart…"
      : lcStatus === "error" ? "Could not load the chart: " + lcErr
      : lcStatus === "ready" ? "No games recorded for this player yet."
      : "Select a player below to see their chart.";
    ctx.fillText(msg, (L + R) / 2, (T + B) / 2);
    $("lcTip").style.display = "none";
    return;
  }

  const pts = lcData.pts;
  const X = (i) => lcX(i, w);
  const YE = (v) => B - v / eTop * ph;
  const YW = (v) => B - v / wTop * ph;

  const perPoint = lcInner(w) / (lcV1 - lcV0);
  const every = Math.max(1, Math.ceil(84 / perPoint));
  for (let i = Math.ceil(lcV0); i <= Math.floor(lcV1); i++) {
    const p = pts[i];
    if (!p || i % every !== 0) continue;
    const x = X(i);
    ctx.fillStyle = "#c9c9d1";
    ctx.fillText(LC_F.day.format(p.t), x, B + 15);
    ctx.fillStyle = "#8b8b95";
    ctx.fillText(LC_F.time.format(p.t), x, B + 31);
  }

  ctx.save();
  ctx.beginPath(); ctx.rect(L, T - 8, pw, ph + 16); ctx.clip();
  ctx.lineWidth = 2.5; ctx.lineJoin = "round"; ctx.lineCap = "round";
  if (pts.length > 1) {
    lcPath(ctx, pts, "won", X, YW);
    ctx.strokeStyle = LC_WON; ctx.stroke();
    lcPath(ctx, pts, "elo", X, YE);
    ctx.strokeStyle = LC_ELO; ctx.stroke();
  }
  let visible = 0;
  pts.forEach((p, i) => { if (i >= lcV0 && i <= lcV1) visible++; });
  if (visible <= 80) {
    pts.forEach((p, i) => {
      if (i < lcV0 || i > lcV1) return;
      ctx.fillStyle = LC_WON; ctx.beginPath(); ctx.arc(X(i), YW(p.won), 3.5, 0, 7); ctx.fill();
      ctx.fillStyle = LC_ELO; ctx.beginPath(); ctx.arc(X(i), YE(p.elo), 3.5, 0, 7); ctx.fill();
    });
  }
  ctx.restore();

  const tip = $("lcTip");
  if (lcHover >= 0 && pts[lcHover]) {
    const p = pts[lcHover], prev = pts[lcHover - 1];
    const x = X(lcHover);
    ctx.strokeStyle = "#8b8b95"; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, T); ctx.lineTo(Math.round(x) + 0.5, B); ctx.stroke();
    for (const [col, y] of [[LC_WON, YW(p.won)], [LC_ELO, YE(p.elo)]]) {
      ctx.fillStyle = "#0d0d0f"; ctx.beginPath(); ctx.arc(x, y, 5.5, 0, 7); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 7); ctx.stroke();
    }
    const de = prev ? ` <span>(${lcSigned(p.elo - prev.elo)})</span>` : "";
    const dw = prev ? ` <span>(${lcSigned(p.won - prev.won)})</span>` : "";
    tip.innerHTML =
      `<div class="lc-tt-date">${LC_F.full.format(p.t)}</div>` +
      `<div class="lc-tt-time">${LC_F.time.format(p.t)} Dubai time</div>` +
      `<div><i style="background:${LC_ELO}"></i>Elo: <b>${fmt(p.elo)}</b>${de}</div>` +
      `<div><i style="background:${LC_WON}"></i>Games Won: <b>${fmt(p.won)}</b>${dw}</div>`;
    tip.style.display = "block";
    const tw = tip.offsetWidth;
    tip.style.left = (x + 16 + tw > w ? x - 16 - tw : x + 16) + "px";
    tip.style.top = (T + 8) + "px";
  } else {
    tip.style.display = "none";
  }
}

function lcDrawNav() {
  const c = $("lcNav");
  const s = lcSetup(c);
  if (!s) return;
  const { ctx, w, h } = s;
  if (!lcReady()) return;
  const L = LC_PAD.l, R = w - LC_PAD.r, pw = R - L;
  const { d0, d1 } = lcData;
  const X = (u) => L + (u - d0) / (d1 - d0) * pw;

  ctx.fillStyle = "#16161a";
  ctx.beginPath(); ctx.roundRect(L, 4, pw, h - 8, 8); ctx.fill();

  const x0 = X(lcV0), x1 = X(lcV1);
  ctx.fillStyle = "rgba(255,255,255,.07)";
  ctx.beginPath(); ctx.roundRect(x0, 4, Math.max(x1 - x0, 2), h - 8, 6); ctx.fill();
  ctx.strokeStyle = "#6b6b78"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.roundRect(x0, 4, Math.max(x1 - x0, 2), h - 8, 6); ctx.stroke();
  ctx.fillStyle = "#c9c9d1";
  for (const x of [x0, x1]) {
    ctx.beginPath(); ctx.roundRect(x - 4, h / 2 - 13, 8, 26, 4); ctx.fill();
  }
}

function lcDrawAll() {
  lcDrawMain();
  lcDrawNav();
}

/* ---------- Interaction ---------- */
const lcLocalX = (e, c) => e.clientX - c.getBoundingClientRect().left;

function lcNearest(mx, w) {
  if (!lcReady()) return -1;
  let best = -1, bd = Infinity;
  lcData.pts.forEach((p, i) => {
    if (i < lcV0 || i > lcV1) return;
    const d = Math.abs(lcX(i, w) - mx);
    if (d < bd) { bd = d; best = i; }
  });
  return best;
}

function lcInitInput() {
  const main = $("lcMain"), nav = $("lcNav");

  main.addEventListener("pointermove", (e) => {
    if (!lcReady()) return;
    const mx = lcLocalX(e, main);
    if (lcPan) {
      const dt = -(mx - lcPan.x) / lcInner(main.clientWidth) * lcPan.w;
      lcV0 = lcPan.v0 + dt; lcV1 = lcV0 + lcPan.w;
      lcClampView();
      lcHover = -1;
    } else {
      lcHover = lcNearest(mx, main.clientWidth);
    }
    lcDrawAll();
  });
  main.addEventListener("pointerleave", () => { lcHover = -1; lcDrawMain(); });
  main.addEventListener("pointerdown", (e) => {
    if (!lcReady()) return;
    main.setPointerCapture(e.pointerId);
    lcPan = { x: lcLocalX(e, main), v0: lcV0, w: lcV1 - lcV0 };
    main.style.cursor = "grabbing";
  });
  const endPan = () => { lcPan = null; main.style.cursor = ""; };
  main.addEventListener("pointerup", endPan);
  main.addEventListener("pointercancel", endPan);
  main.addEventListener("dblclick", () => {
    if (!lcReady()) return;
    lcV0 = lcData.d0; lcV1 = lcData.d1;
    lcDrawAll();
  });
  main.addEventListener("wheel", (e) => {
    if (!lcReady()) return;
    e.preventDefault();
    const inner = lcInner(main.clientWidth);
    const f = Math.min(Math.max((lcLocalX(e, main) - LC_PAD.l - LC_EDGE) / inner, 0), 1);
    const w = lcV1 - lcV0;
    const nw = Math.min(Math.max(w * (e.deltaY < 0 ? 0.8 : 1.25), lcMinWin()), lcData.d1 - lcData.d0);
    const ua = lcV0 + f * w;
    lcV0 = ua - f * nw;
    lcV1 = lcV0 + nw;
    lcClampView();
    lcHover = -1;
    lcDrawAll();
  }, { passive: false });

  const navW = () => nav.clientWidth - LC_PAD.l - LC_PAD.r;
  const navX = (u) => LC_PAD.l + (u - lcData.d0) / (lcData.d1 - lcData.d0) * navW();
  const navPick = (e) => {
    const x = lcLocalX(e, nav);
    if (Math.abs(x - navX(lcV0)) <= 10) return "l";
    if (Math.abs(x - navX(lcV1)) <= 10) return "r";
    return "move";
  };

  nav.addEventListener("pointerdown", (e) => {
    if (!lcReady()) return;
    nav.setPointerCapture(e.pointerId);
    const kind = navPick(e);
    const x = lcLocalX(e, nav);
    if (kind === "move" && (x < navX(lcV0) || x > navX(lcV1))) {
      const w = lcV1 - lcV0;
      const uc = lcData.d0 + (x - LC_PAD.l) / navW() * (lcData.d1 - lcData.d0);
      lcV0 = uc - w / 2; lcV1 = lcV0 + w;
      lcClampView();
      lcDrawAll();
    }
    lcNavDrag = { kind, x, v0: lcV0, v1: lcV1 };
  });
  nav.addEventListener("pointermove", (e) => {
    if (!lcReady()) return;
    if (!lcNavDrag) {
      nav.style.cursor = navPick(e) === "move" ? "grab" : "ew-resize";
      return;
    }
    const dt = (lcLocalX(e, nav) - lcNavDrag.x) / navW() * (lcData.d1 - lcData.d0);
    const { kind, v0, v1 } = lcNavDrag;
    const min = lcMinWin();
    if (kind === "l") lcV0 = Math.min(Math.max(v0 + dt, lcData.d0), v1 - min);
    else if (kind === "r") lcV1 = Math.max(Math.min(v1 + dt, lcData.d1), v0 + min);
    else { lcV0 = v0 + dt; lcV1 = v1 + dt; lcClampView(); }
    lcHover = -1;
    lcDrawAll();
  });
  const endNav = () => { lcNavDrag = null; };
  nav.addEventListener("pointerup", endNav);
  nav.addEventListener("pointercancel", endNav);

  $("lcName").onclick = () => {
    const p = lcPlayer();
    if (p) openProfile(p, lcMode);
  };

  if (window.ResizeObserver) {
    const ro = new ResizeObserver(() => lcDrawAll());
    ro.observe(main);
    ro.observe(nav);
  }
}

lcInitInput();
