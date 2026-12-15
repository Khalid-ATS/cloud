const SUPABASE_URL = "https://dtwjulokzfzkxngarrax.supabase.co";
const SUPABASE_KEY = "sb_publishable_NnGoNuWIzw-LuN_Xebv8ag_TDBRNT8Y";
const db = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

const $ = (id) => document.getElementById(id);
const n0 = (x) => Number(x) || 0;
const fmt = (x) => x.toLocaleString("en-US");
const eloOf = (stats) => Math.max(n0(stats.gross_elo_earned) - n0(stats.gross_elo_lost), 0);
const signedFmt = (x) => (x > 0 ? "+" : "") + fmt(x);
const padId = (id) => (/^\d+$/.test(id) ? id.padStart(4, "0") : id);

let players = [];
let adminPassword = "";

const MODES = [
  { key: "solo", label: "Solos" },
  { key: "duo",  label: "Duos" },
  { key: "trio", label: "Trios", disabled: true },
];
const modeLabel = (m) => (MODES.find(x => x.key === m) || MODES[0]).label;

const STAT_KEYS = [
  "games_won", "games_lost", "game_streak", "game_best_streak",
  "perfect_predictions", "imperfect_predictions",
  "gross_elo_earned", "gross_elo_lost", "peak_elo",
  "career_points", "highest_single_game_points",
];

const LOSS_KEYS = ["game_loss_streak", "game_best_loss_streak"];

const statKey = (mode, key) => (mode === "duo" ? "duo_" + key : key);

function forMode(p, mode) {
  if (mode !== "duo") return p;
  const v = { ...p };
  for (const k of [...STAT_KEYS, ...LOSS_KEYS]) v[k] = p["duo_" + k];
  return v;
}

function buildModeSeg(box, current, onPick) {
  box.innerHTML = "";
  for (const m of MODES) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = m.label;
    if (m.key === current) b.className = "on";
    if (m.disabled) { b.disabled = true; b.title = "Coming soon"; }
    else b.onclick = () => onPick(m.key);
    box.append(b);
  }
}

let gameMode = "solo";

function byId(a, b) {
  const an = /^\d+$/.test(a.id), bn = /^\d+$/.test(b.id);
  if (an && bn) return Number(a.id) - Number(b.id);
  if (an) return -1;
  if (bn) return 1;
  return a.id.localeCompare(b.id);
}
