let tierFilter = "all";

const COLORS = { elo: "#2dd4bf", games: "#e0a43a", win: "#2f9e55", acc: "#4aa3ff", streak: "#8f7bff" };

function setView(v) {
  $("profiles").classList.toggle("hidden", v !== "profiles");
  $("rankings").classList.toggle("hidden", v !== "rankings");
  $("chart").classList.toggle("hidden", v !== "chart");
  $("history").classList.toggle("hidden", v !== "history");
  if (v === "chart") chartShown();
  if (v === "history" && typeof gtTabShown === "function") gtTabShown();
  document.querySelectorAll(".nav-tab").forEach(b => b.classList.toggle("on", b.dataset.view === v));
  hideTip();
}

document.querySelectorAll(".nav-tab").forEach(b => { b.onclick = () => setView(b.dataset.view); });

$("tierSel").innerHTML = `<option value="all">All</option>` + TIERS.map((t, i) => `<option value="${i}">${t}</option>`).join("");
$("tierSel").onchange = () => { tierFilter = $("tierSel").value; renderRankings(); };

const eloOf = (p) => Math.max(n0(p.gross_elo_earned) - n0(p.gross_elo_lost), 0);
const gamesOf = (v) => n0(v.games_won) + n0(v.games_lost);
const idTag = (p) => "#" + (/^\d+$/.test(p.id) ? p.id.padStart(4, "0") : p.id);
const milestoneOf = (elo) => {
  if (elo < 100) return 100;
  if (elo < 500) return 500;
  if (elo < 1000) return 1000;
  const step = Math.pow(10, Math.floor(Math.log10(elo)));
  return (Math.floor(elo / step) + 1) * step;
};
const eloText = (elo) => `${fmt(elo)} (${fmt(milestoneOf(elo) - elo)} more to ${fmt(milestoneOf(elo))})`;
const clampPct = (x) => Math.max(0, Math.min(100, x));

function barCell(text, pct, color) {
  const cell = document.createElement("div");
  cell.className = "bcell";
  cell.style.cssText = "flex-direction:column;align-items:stretch;justify-content:center;gap:7px;";

  const value = document.createElement("span");
  value.className = "bval";
  value.style.cssText = "min-width:0;line-height:1.25;";
  value.textContent = text;

  const track = document.createElement("div");
  track.className = "bar";
  track.style.cssText = "flex:none;width:100%;min-width:0;";

  const fill = document.createElement("i");
  fill.style.width = clampPct(pct) + "%";
  fill.style.background = color;
  track.appendChild(fill);

  cell.append(value, track);
  return cell;
}

function buildRow(x, maxElo, maxGames, maxStreak) {
  const p = x.p, v = x.v;
  const gp = gamesOf(v);
  const winRate = gp === 0 ? 0 : n0(v.games_won) / gp * 100;
  const preds = n0(v.perfect_predictions) + n0(v.imperfect_predictions);
  const acc = preds === 0 ? 0 : n0(v.perfect_predictions) / preds * 100;
  const streak = n0(v.game_streak);

  const row = document.createElement("div");
  row.className = "brow row";
  row.onclick = () => openProfile(p, gameMode);

  const pos = document.createElement("div");
  pos.className = "pos" + (x.pos <= 3 ? " p" + x.pos : "");
  pos.textContent = x.pos;

  const idc = document.createElement("div");
  idc.className = "idc";
  idc.textContent = idTag(p);

  const pl = document.createElement("div");
  pl.className = "pl";
  const nm = document.createElement("span");
  nm.className = "pname";
  nm.textContent = p.display_name;
  const icon = document.createElement("span");
  icon.style.display = "inline-flex";
  icon.innerHTML = rankIcon(x.r.t, x.r.d);
  pl.append(makeAvatar(p), nm, icon);

  row.append(
    pos, idc, pl,
    barCell(eloText(x.elo), x.elo / maxElo * 100, COLORS.elo),
    barCell(`${gp} out of ${maxGames}`, gp / maxGames * 100, COLORS.games),
    barCell(round1(winRate) + "%", winRate, COLORS.win),
    barCell(round1(acc) + "%", acc, COLORS.acc),
    barCell(streak, streak / maxStreak * 100, COLORS.streak)
  );
  return row;
}

function renderRankings() {
  hideTip();
  const box = $("boardRows");
  const q = $("search").value.trim().toLowerCase();

  const all = players.map(p => {
    const v = forMode(p, gameMode);
    return { p, v, elo: eloOf(v), r: rankFor(v) };
  });

  const maxGames = Math.max(1, ...all.map(x => gamesOf(x.v)));
  const maxStreak = Math.max(1, ...all.map(x => n0(x.v.game_streak)));

  let pool = tierFilter === "all" ? all : all.filter(x => x.r.t === Number(tierFilter));
  pool.sort((a, b) => b.elo - a.elo || byId(a.p, b.p));
  pool.forEach((x, i) => { x.pos = i + 1; });

  const maxElo = Math.max(1, ...pool.map(x => x.elo));

  const shown = q ? pool.filter(x =>
    x.p.display_name.toLowerCase().includes(q) ||
    x.p.username.toLowerCase().includes(q) ||
    x.p.id.toLowerCase().includes(q) ||
    tagFor(x.p).toLowerCase().includes(q)) : pool;

  if (!shown.length) {
    box.innerHTML = `<div class="empty" style="padding:40px">No players found.</div>`;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const x of shown) frag.appendChild(buildRow(x, maxElo, maxGames, maxStreak));
  box.replaceChildren(frag);
}

function renderAll() {
  render();
  renderRankings();
  renderChartPage();
  if (typeof gtRender === "function") gtRender();
}

function renderModeSegs() {
  buildModeSeg($("rankSeg"), gameMode, setGameMode);
}

function setGameMode(m) {
  gameMode = m;
  renderModeSegs();
  renderAll();
}

renderModeSegs();
