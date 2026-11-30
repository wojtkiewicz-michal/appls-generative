// Copies the Geist fonts from npm and draws the app icons, so the repo holds text files only.
import { mkdirSync, copyFileSync, writeFileSync, existsSync } from "node:fs";
import { deflateSync } from "node:zlib";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const geist = join(root, "node_modules/geist/dist/fonts");
mkdirSync(join(root, "src/fonts"), { recursive: true });
copyFileSync(join(geist, "geist-sans/Geist-Variable.woff2"), join(root, "src/fonts/Geist-Variable.woff2"));
copyFileSync(join(geist, "geist-mono/GeistMono-Regular.woff2"), join(root, "src/fonts/GeistMono-Regular.woff2"));
const lic = join(root, "node_modules/geist/LICENSE.txt");
if (existsSync(lic)) copyFileSync(lic, join(root, "src/fonts/OFL.txt"));

// ---- icons: paper sheet with a few flowing lines, antialiased by supersampling
const crcT = new Uint32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (t, d) => { const o = Buffer.alloc(12 + d.length); o.writeUInt32BE(d.length, 0); o.write(t, 4); d.copy(o, 8); o.writeUInt32BE(crc(Buffer.concat([Buffer.from(t), d])), 8 + d.length); return o; };
function png(w, h, rgb) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; rgb.copy(raw, y * (w * 3 + 1) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
function icon(size, padFrac) {
  const SS = 3, S = size * SS;
  const hex = (c) => [parseInt(c.slice(1, 3), 16), parseInt(c.slice(3, 5), 16), parseInt(c.slice(5, 7), 16)];
  const bg = hex("#0f0f0f"), paper = hex("#F2EEE6"), ink = hex("#1c1b19"), blue = hex("#2b3f73");
  const p = padFrac * S, span = S - 2 * p, lw = Math.max(1.5, S / 110) / 2;
  const lines = [];
  for (let k = 0; k < 9; k++) {
    const pts = [];
    for (let i = 0; i < 60; i++) { const t = i / 59; pts.push([p + span * (0.12 + 0.76 * t), p + span * (0.2 + k * 0.075) + span * 0.06 * Math.sin(t * 5 + k * 0.6)]); }
    lines.push({ pts, col: k === 5 ? blue : ink });
  }
  const dist = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1]; const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); };
  const out = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const acc = [0, 0, 0];
    for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
      const X = x * SS + sx + 0.5, Y = y * SS + sy + 0.5;
      let c = X >= p && X <= S - p && Y >= p && Y <= S - p ? paper : bg;
      if (c === paper) for (const l of lines) {
        let hit = false;
        for (let i = 1; i < l.pts.length && !hit; i++) if (dist(X, Y, l.pts[i - 1], l.pts[i]) < lw) hit = true;
        if (hit) { c = l.col; break; }
      }
      acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
    }
    const o = (y * size + x) * 3;
    for (let k = 0; k < 3; k++) out[o + k] = Math.round(acc[k] / (SS * SS));
  }
  return png(size, size, out);
}
const ic = join(root, "public/icons");
mkdirSync(ic, { recursive: true });
for (const [name, size, pad] of [["icon-192.png", 192, 0.14], ["icon-512.png", 512, 0.14], ["icon-512-maskable.png", 512, 0.22], ["apple-touch-icon.png", 180, 0.12]]) {
  if (!existsSync(join(ic, name)) || process.argv.includes("--force")) writeFileSync(join(ic, name), icon(size, pad));
}
console.log("prebuild: fonts copied, icons ready");
