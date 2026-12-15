const TIERS = ["Bronze", "Silver", "Gold", "Platinum", "Diamond", "Obsidian"];
const ROMAN = ["I", "II", "III", "IV", "V"];
const DIVISION_SIZE = 50;
const TOP_DIVISION = TIERS.length * ROMAN.length - 1;

function rankFor(stats, mode = gameMode) {
  const step = Math.min(Math.floor(eloOf(stats) / DIVISION_SIZE), TOP_DIVISION);
  const t = Math.floor(step / ROMAN.length);
  const d = step % ROMAN.length;
  const low = step * DIVISION_SIZE;
  const range = step === TOP_DIVISION ? fmt(low) + "+" : fmt(low) + "-" + fmt(low + DIVISION_SIZE - 1);
  return { t, d, title: modeLabel(mode) + " " + TIERS[t] + " " + ROMAN[d], info: "Rank by " + modeLabel(mode) + " Elo: " + range };
}

function nextMilestoneOf(elo) {
  if (elo < TOP_DIVISION * DIVISION_SIZE) return (Math.floor(elo / DIVISION_SIZE) + 1) * DIVISION_SIZE;
  const step = Math.pow(10, Math.floor(Math.log10(elo)));
  return (Math.floor(elo / step) + 1) * step;
}

function rankIcon(t, d) {
  const textColor = t >= 1 && t <= 3 ? "#23232a" : "#ffffff";
  const size = d === 2 ? 9 : d === 1 || d === 3 ? 10 : 12;
  return `<svg class="bicon rank" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12" fill="url(#gR${t})"/><text x="12" y="16.2" text-anchor="middle" font-size="${size}" font-weight="800" font-family="system-ui,sans-serif" fill="${textColor}">${ROMAN[d]}</text></svg>`;
}

function rankChipHtml(stats, mode = gameMode) {
  const r = rankFor(stats, mode);
  return `<span class="bchip bchip-r${r.t}" data-title="${r.title}" data-info="${r.info}">${rankIcon(r.t, r.d)}${r.title}</span>`;
}
