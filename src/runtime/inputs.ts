// Sketch-side access to project assets: image sampling, SVG drawings, data and single-stroke text.
import type { Polyline } from "../model";
import FONTS from "../strokefonts/fonts.json";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RawImage {
  w: number;
  h: number;
  data: Uint8ClampedArray; // RGBA
}

/** Samples an image placed on the sheet. All coordinates in mm. */
export class ImageSampler {
  private blurred = new Map<number, ImageSampler>();
  private lum: Float32Array;
  constructor(private img: RawImage, readonly rect: Rect) {
    const n = img.w * img.h;
    this.lum = new Float32Array(n);
    const d = img.data;
    for (let i = 0; i < n; i++) this.lum[i] = (0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]) / 255;
  }
  /** pixel size of the working image */
  get width() { return this.img.w; }
  get height() { return this.img.h; }
  /** mm covered by one pixel */
  get pixelMm() { return this.rect.w / this.img.w; }
  /** Where the image sits on the sheet (mm). Trace or fill within this to use the whole image. */
  get bounds() { return { x: this.rect.x, y: this.rect.y, w: this.rect.w, h: this.rect.h }; }

  inside(x: number, y: number): boolean {
    const r = this.rect;
    return x >= r.x && y >= r.y && x <= r.x + r.w && y <= r.y + r.h;
  }
  private uv(x: number, y: number): [number, number] {
    return [((x - this.rect.x) / this.rect.w) * this.img.w - 0.5, ((y - this.rect.y) / this.rect.h) * this.img.h - 0.5];
  }
  private lumAt(i: number, j: number) {
    const { w, h } = this.img;
    return this.lum[Math.min(h - 1, Math.max(0, j)) * w + Math.min(w - 1, Math.max(0, i))];
  }
  /** Brightness 0 (black) to 1 (white); 1 outside the image. */
  brightness(x: number, y: number): number {
    if (!this.inside(x, y)) return 1;
    const [u, v] = this.uv(x, y);
    const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j;
    const a = this.lumAt(i, j), b = this.lumAt(i + 1, j), c = this.lumAt(i, j + 1), d = this.lumAt(i + 1, j + 1);
    return (a * (1 - fu) + b * fu) * (1 - fv) + (c * (1 - fu) + d * fu) * fv;
  }
  darkness(x: number, y: number): number {
    return 1 - this.brightness(x, y);
  }
  /** [r, g, b] 0-255; white outside the image. */
  rgb(x: number, y: number): [number, number, number] {
    if (!this.inside(x, y)) return [255, 255, 255];
    const [u, v] = this.uv(x, y);
    const { w, h, data } = this.img;
    const i = Math.min(w - 1, Math.max(0, Math.round(u)));
    const j = Math.min(h - 1, Math.max(0, Math.round(v)));
    const k = (j * w + i) * 4;
    return [data[k], data[k + 1], data[k + 2]];
  }
  color(x: number, y: number): string {
    const [r, g, b] = this.rgb(x, y);
    return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
  }
  /** Brightness gradient per mm: [gx, gy]. */
  gradient(x: number, y: number): [number, number] {
    const e = this.pixelMm;
    return [(this.brightness(x + e, y) - this.brightness(x - e, y)) / (2 * e), (this.brightness(x, y + e) - this.brightness(x, y - e)) / (2 * e)];
  }
  /** Edge strength 0..1 (how sharply brightness changes here). */
  edge(x: number, y: number): number {
    const [gx, gy] = this.gradient(x, y);
    return Math.min(1, Math.hypot(gx, gy) * this.pixelMm * 4);
  }
  /** Direction along contours (radians), useful for lines that follow the image. */
  angle(x: number, y: number): number {
    const [gx, gy] = this.gradient(x, y);
    return Math.atan2(gy, gx) + Math.PI / 2;
  }
  /** A softened copy of the image; radius in mm. */
  blur(radiusMm: number): ImageSampler {
    const key = Math.round(radiusMm * 100);
    if (key <= 0) return this;
    let s = this.blurred.get(key);
    if (!s) {
      s = new ImageSampler(blurImage(this.img, radiusMm / this.pixelMm), this.rect);
      this.blurred.set(key, s);
    }
    return s;
  }
}

/** Box-blur (three passes approximate a Gaussian), on a reduced copy for large radii. */
function blurImage(img: RawImage, rpx: number): RawImage {
  const f = Math.max(1, Math.floor(rpx / 4));
  const w = Math.max(1, Math.floor(img.w / f)), h = Math.max(1, Math.floor(img.h / f));
  let a = new Float32Array(w * h * 3);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++)
      for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let y = 0; y < f; y++) for (let x = 0; x < f; x++) sum += img.data[((j * f + y) * img.w + i * f + x) * 4 + c];
        a[(j * w + i) * 3 + c] = sum / (f * f);
      }
  const r = Math.max(1, Math.round(rpx / f / 1.7));
  let b = new Float32Array(a.length);
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < h; j++)
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let i = -r; i <= r; i++) acc += a[(j * w + Math.min(w - 1, Math.max(0, i))) * 3 + c];
        for (let i = 0; i < w; i++) {
          b[(j * w + i) * 3 + c] = acc / (2 * r + 1);
          acc += a[(j * w + Math.min(w - 1, i + r + 1)) * 3 + c] - a[(j * w + Math.max(0, i - r)) * 3 + c];
        }
      }
    [a, b] = [b, a];
    for (let i = 0; i < w; i++)
      for (let c = 0; c < 3; c++) {
        let acc = 0;
        for (let j = -r; j <= r; j++) acc += a[(Math.min(h - 1, Math.max(0, j)) * w + i) * 3 + c];
        for (let j = 0; j < h; j++) {
          b[(j * w + i) * 3 + c] = acc / (2 * r + 1);
          acc += a[(Math.min(h - 1, j + r + 1) * w + i) * 3 + c] - a[(Math.max(0, j - r) * w + i) * 3 + c];
        }
      }
    [a, b] = [b, a];
  }
  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    data[i * 4] = a[i * 3];
    data[i * 4 + 1] = a[i * 3 + 1];
    data[i * 4 + 2] = a[i * 3 + 2];
    data[i * 4 + 3] = 255;
  }
  return { w, h, data };
}

export interface FitOpts {
  /** cover fills the area (crops), contain shows it whole, stretch distorts, none keeps true size (SVG) */
  fit?: "cover" | "contain" | "stretch" | "none";
  /** area to place into (mm); defaults to the drawable area inside the margin */
  area?: Rect;
  /** move the placed image (mm) */
  x?: number;
  y?: number;
  /** extra scale on top of the fit */
  scale?: number;
}

export function placeRect(w: number, h: number, area: Rect, o: FitOpts): Rect {
  // default: whole input visible, centred in the working area
  const fit = o.fit ?? "contain";
  let rw = w, rh = h;
  if (fit === "stretch") { rw = area.w; rh = area.h; }
  else if (fit === "cover" || fit === "contain") {
    const k = fit === "cover" ? Math.max(area.w / w, area.h / h) : Math.min(area.w / w, area.h / h);
    rw = w * k;
    rh = h * k;
  }
  const s = o.scale ?? 1;
  rw *= s;
  rh *= s;
  const x = area.x + (area.w - rw) / 2;
  const y = area.y + (area.h - rh) / 2;
  return { x: x + (o.x ?? 0), y: y + (o.y ?? 0), w: rw, h: rh };
}

// ------------------------------------------------------------------ text

type FontData = { name: string; licence: string; cap: number; ascent: number; glyphs: Record<string, [number, number[][]]> };
const fonts = FONTS as unknown as Record<string, FontData>;
const capCache = new Map<string, number>();

export const FONT_NAMES = Object.keys(fonts);

function capHeight(id: string): number {
  if (!capCache.has(id)) {
    const H = fonts[id].glyphs["H"];
    let top = 0;
    for (const pl of H?.[1] ?? []) for (let i = 1; i < pl.length; i += 2) top = Math.max(top, pl[i]);
    capCache.set(id, top || 650);
  }
  return capCache.get(id)!;
}

export interface TextOpts {
  /** height of capital letters in mm (default 5) */
  size?: number;
  font?: string;
  align?: "left" | "centre" | "center" | "right";
  /** extra space between letters, mm */
  spacing?: number;
  /** line height as a multiple of size (default 1.7) */
  lineHeight?: number;
  /** wrap width in mm */
  width?: number;
}

/** Single-stroke text as polylines. (x, y) is the left of the first baseline. */
export function textPaths(str: string, x: number, y: number, o: TextOpts = {}): Polyline[] {
  const id = o.font && fonts[o.font] ? o.font : "hershey-sans";
  const f = fonts[id];
  const size = o.size ?? 5;
  const k = size / capHeight(id);
  const sp = o.spacing ?? 0;
  const adv = (ch: string) => (f.glyphs[ch] ?? f.glyphs["?"] ?? [500, []])[0] * k + sp;
  const lines: string[] = [];
  for (const para of str.split("\n")) {
    if (!o.width) { lines.push(para); continue; }
    let cur = "";
    for (const word of para.split(" ")) {
      const t = cur ? cur + " " + word : word;
      if ([...t].reduce((a, c) => a + adv(c), 0) > o.width && cur) { lines.push(cur); cur = word; }
      else cur = t;
    }
    lines.push(cur);
  }
  const out: Polyline[] = [];
  lines.forEach((line, li) => {
    const w = [...line].reduce((a, c) => a + adv(c), 0) - sp;
    const al = o.align ?? "left";
    let cx = al === "right" ? x - w : al === "centre" || al === "center" ? x - w / 2 : x;
    const by = y + li * size * (o.lineHeight ?? 1.7);
    for (const ch of line) {
      const g = f.glyphs[ch] ?? f.glyphs["?"];
      if (g) for (const pl of g[1]) {
        const p: Polyline = [];
        for (let i = 0; i < pl.length; i += 2) p.push([cx + pl[i] * k, by - pl[i + 1] * k]);
        out.push(p);
      }
      cx += adv(ch);
    }
  });
  return out;
}

export function textWidth(str: string, o: TextOpts = {}): number {
  const id = o.font && fonts[o.font] ? o.font : "hershey-sans";
  const f = fonts[id];
  const k = (o.size ?? 5) / capHeight(id);
  return [...str].reduce((a, c) => a + ((f.glyphs[c] ?? [500])[0] as number) * k + (o.spacing ?? 0), 0) - (o.spacing ?? 0);
}
