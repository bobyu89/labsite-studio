// 社群貼文的配圖: a 1200×630 picture (the size Facebook and LinkedIn show in
// full) with the headline, the lab's name and the date, in the site's own
// colours. Drawn on a canvas in the browser; nothing is uploaded.

// The site's colours from its theme.css text → { bg, ink, accent }.
export function cardColors(themeCss = "") {
  const v = (name) => (new RegExp(`--${name}\\s*:\\s*(#[0-9a-fA-F]{3,8})`).exec(themeCss) || [])[1];
  return { bg: v("wall") || "#ffffff", ink: v("ink") || "#171717", accent: v("zone-research") || v("accent") || "#b23a0a" };
}

// Breaks a headline into lines that fit `max` width. Chinese breaks anywhere;
// Latin words stay whole.
export function wrapText(measure, text, max) {
  const tokens = String(text || "").match(/[A-Za-z0-9'’.-]+|\s+|[^\sA-Za-z0-9]/g) || [];
  const lines = [];
  let line = "";
  for (const t of tokens) {
    if (measure(line + t) > max && line.trim()) {
      lines.push(line.trim());
      line = /^\s+$/.test(t) ? "" : t;
    } else line += t;
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

// → a PNG blob.
export async function drawCard({ headline, name, date, colors }) {
  const W = 1200;
  const H = 630;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext("2d");
  const font = '"Noto Sans TC", "PingFang TC", "Microsoft JhengHei", system-ui, sans-serif';
  c.fillStyle = colors.bg;
  c.fillRect(0, 0, W, H);
  c.fillStyle = colors.accent;
  c.fillRect(0, 0, 28, H);
  c.fillStyle = colors.ink;
  c.textBaseline = "top";
  let size = 84;
  let lines = [];
  for (; size >= 48; size -= 6) {
    c.font = `900 ${size}px ${font}`;
    lines = wrapText((s) => c.measureText(s).width, headline, W - 200);
    if (lines.length <= 3) break;
  }
  lines = lines.slice(0, 4);
  const lineHeight = Math.round(size * 1.3);
  let y = Math.round((H - 150 - lines.length * lineHeight) / 2) + 40;
  for (const l of lines) {
    c.fillText(l, 100, y);
    y += lineHeight;
  }
  c.fillStyle = colors.accent;
  c.fillRect(100, H - 150, 96, 8);
  c.fillStyle = colors.ink;
  c.font = `700 34px ${font}`;
  c.fillText(String(name || ""), 100, H - 120, W - 420);
  if (date) {
    c.font = `500 30px ${font}`;
    c.textAlign = "right";
    c.fillText(String(date), W - 80, H - 116);
  }
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}
