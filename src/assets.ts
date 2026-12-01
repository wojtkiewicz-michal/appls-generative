// Project assets on the main thread: images are decoded and reduced to the sampling
// resolution, SVG drawings are converted to polylines in mm, CSV/JSON is parsed.
// The results are sent once to the sketch worker.
import type { AssetKind, AssetRec, Polyline } from "./model";
import { assetStore } from "./store";

export type AssetPayload =
  | { name: string; kind: "image"; w: number; h: number; data: Uint8ClampedArray }
  | { name: string; kind: "svg"; w: number; h: number; paths: Polyline[]; colors: string[]; layers: string[] }
  | { name: string; kind: "data"; value: unknown };

const IMG = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp|tiff?)$/i;

export function kindOf(name: string, mime = ""): AssetKind | null {
  if (/\.svg$/i.test(name) || mime === "image/svg+xml") return "svg";
  if (IMG.test(name) || mime.startsWith("image/")) return "image";
  if (/\.(csv|tsv|json|txt)$/i.test(name)) return "data";
  return null;
}

export function mimeFor(name: string): string {
  const ext = name.split(".").pop()!.toLowerCase();
  return (
    { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", avif: "image/avif", heic: "image/heic", heif: "image/heif", svg: "image/svg+xml", csv: "text/csv", tsv: "text/tab-separated-values", json: "application/json", txt: "text/plain", bmp: "image/bmp", tif: "image/tiff", tiff: "image/tiff" } as Record<string, string>
  )[ext] ?? "application/octet-stream";
}

async function decode(blob: Blob): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(blob, { imageOrientation: "from-image" } as ImageBitmapOptions);
  } catch {
    // some browsers need an <img> for formats like HEIC
    const url = URL.createObjectURL(blob);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return await createImageBitmap(img);
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

export async function addFiles(projectId: string, files: File[], existing: string[]): Promise<{ added: AssetRec[]; errors: string[] }> {
  const added: AssetRec[] = [];
  const errors: string[] = [];
  for (const f of files) {
    const kind = kindOf(f.name, f.type);
    if (!kind) { errors.push(`${f.name}: not an image, SVG, CSV or JSON file`); continue; }
    let name = f.name.replace(/[\\/:*?"<>|]+/g, "-");
    if (/^image\.(jpe?g|png)$/i.test(name)) name = `photo-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${name.split(".").pop()}`; // iPad photos all arrive as image.jpg
    let n = 2;
    const base = name.replace(/(\.[^.]+)$/, "");
    const ext = name.slice(base.length);
    while (existing.includes(name) || added.some((a) => a.name === name)) name = `${base}-${n++}${ext}`;
    const rec: AssetRec = { key: `${projectId}/${name}`, projectId, name, mime: f.type || mimeFor(name), blob: f, size: f.size, updated: Date.now() };
    if (kind === "image") {
      try {
        const bmp = await decode(f);
        rec.w = bmp.width;
        rec.h = bmp.height;
        bmp.close();
      } catch {
        errors.push(`${f.name}: this browser cannot read this image format (try JPEG or PNG)`);
        continue;
      }
    }
    await assetStore.put(rec);
    added.push(rec);
  }
  return { added, errors };
}

// ------------------------------------------------------------------ payloads for the worker

const cache = new Map<string, AssetPayload>();
const bitmaps = new Map<string, ImageBitmap>();

/** A small bitmap for drawing the guide under the drawing. */
export async function guideBitmap(rec: AssetRec): Promise<ImageBitmap | null> {
  const k = rec.key + rec.updated;
  if (bitmaps.has(k)) return bitmaps.get(k)!;
  try {
    const full = await decode(rec.blob);
    const s = Math.min(1, 1600 / Math.max(full.width, full.height));
    const c = new OffscreenCanvas(Math.round(full.width * s), Math.round(full.height * s));
    c.getContext("2d")!.drawImage(full, 0, 0, c.width, c.height);
    full.close();
    const b = c.transferToImageBitmap();
    bitmaps.set(k, b);
    return b;
  } catch {
    return null;
  }
}

export async function payloadFor(rec: AssetRec, res: number): Promise<AssetPayload | null> {
  const k = `${rec.key}|${rec.updated}|${res}`;
  if (cache.has(k)) return cache.get(k)!;
  const kind = kindOf(rec.name, rec.mime);
  let p: AssetPayload | null = null;
  if (kind === "image") {
    const bmp = await decode(rec.blob);
    const s = Math.min(1, res / Math.max(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * s));
    const h = Math.max(1, Math.round(bmp.height * s));
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    const x = c.getContext("2d", { willReadFrequently: true })!;
    x.imageSmoothingQuality = "high";
    x.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    p = { name: rec.name, kind: "image", w, h, data: x.getImageData(0, 0, w, h).data };
  } else if (kind === "svg") {
    p = { name: rec.name, kind: "svg", ...parseSvg(await rec.blob.text()) };
  } else if (kind === "data") {
    const text = await rec.blob.text();
    p = { name: rec.name, kind: "data", value: /\.json$/i.test(rec.name) ? JSON.parse(text) : /\.(csv|tsv)$/i.test(rec.name) ? parseCsv(text) : text };
  }
  if (p) {
    for (const key of [...cache.keys()]) if (key.startsWith(rec.key + "|")) cache.delete(key);
    cache.set(k, p);
  }
  return p;
}

// ------------------------------------------------------------------ CSV

export function parseCsv(text: string): Record<string, string | number>[] {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = first.includes("\t") ? "\t" : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === delim) { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.some((v) => v !== "")) rows.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v !== "")) rows.push(row);
  const head = (rows.shift() ?? []).map((h, i) => h.trim() || `col${i + 1}`);
  return rows.map((r) => Object.fromEntries(head.map((h, i) => {
    const v = (r[i] ?? "").trim();
    const n = Number(v.replace(",", "."));
    return [h, v !== "" && !Number.isNaN(n) ? n : v];
  })));
}

// ------------------------------------------------------------------ SVG

function toMm(len: string | null, fallbackPx: number): number {
  if (!len) return fallbackPx * (25.4 / 96);
  const m = len.trim().match(/^([\d.eE+-]+)\s*(mm|cm|in|pt|pc|px)?$/);
  if (!m) return fallbackPx * (25.4 / 96);
  const v = parseFloat(m[1]);
  return v * ({ mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96 } as Record<string, number>)[m[2] ?? "px"];
}

function hexOf(css: string): string {
  const m = css.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!m) return "#1c1b19";
  return "#" + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join("");
}

/** Converts every drawn shape in an SVG to polylines in millimetres (true scale, origin top-left). */
export function parseSvg(text: string): { w: number; h: number; paths: Polyline[]; colors: string[]; layers: string[] } {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  const src = doc.documentElement;
  if (src.nodeName.toLowerCase() !== "svg") throw new Error("Not a valid SVG file");
  const vb = (src.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number);
  const vbW = vb.length === 4 ? vb[2] : parseFloat(src.getAttribute("width") ?? "100");
  const vbH = vb.length === 4 ? vb[3] : parseFloat(src.getAttribute("height") ?? "100");
  const wMm = toMm(src.getAttribute("width"), vbW);
  const hMm = toMm(src.getAttribute("height"), vbH);
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-100000px;top:0;visibility:hidden;pointer-events:none";
  const svg = document.importNode(src, true) as unknown as SVGSVGElement;
  // render at 1 px per mm so the transform maps straight to millimetres
  svg.setAttribute("width", `${wMm}px`);
  svg.setAttribute("height", `${hMm}px`);
  if (vb.length !== 4) svg.setAttribute("viewBox", `0 0 ${vbW} ${vbH}`);
  host.append(svg);
  document.body.append(host);
  const paths: Polyline[] = [];
  const colors: string[] = [];
  const layers: string[] = [];
  try {
    const els = svg.querySelectorAll("path, line, polyline, polygon, rect, circle, ellipse");
    els.forEach((el) => {
      const g = el as SVGGeometryElement;
      if (g.closest("defs, clipPath, mask, symbol")) return;
      const m = g.getCTM();
      if (!m) return;
      let total = 0;
      try { total = g.getTotalLength(); } catch { return; }
      if (!(total > 0)) return;
      const scale = Math.hypot(m.a, m.b) || 1;
      const step = Math.max(total / 20000, 0.2 / scale); // about 0.2 mm
      const n = Math.ceil(total / step);
      let cur: Polyline = [];
      let prev: DOMPoint | null = null;
      for (let i = 0; i <= n; i++) {
        const p = g.getPointAtLength(Math.min(total, i * step));
        if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) > step * 1.8) {
          if (cur.length > 1) paths.push(cur);
          cur = [];
        }
        cur.push([m.a * p.x + m.c * p.y + m.e, m.b * p.x + m.d * p.y + m.f]);
        prev = p;
      }
      if (cur.length > 1) paths.push(cur);
      const cs = getComputedStyle(g);
      const stroke = cs.stroke && cs.stroke !== "none" ? cs.stroke : cs.fill;
      const layer = (g.closest("g[*|label], g[id]") as Element | null);
      const label = layer?.getAttribute("inkscape:label") ?? layer?.getAttributeNS("http://www.inkscape.org/namespaces/inkscape", "label") ?? layer?.id ?? "";
      while (colors.length < paths.length) { colors.push(hexOf(stroke)); layers.push(label); }
    });
  } finally {
    host.remove();
  }
  return { w: wMm, h: hMm, paths: paths.map((p) => simplify(p, 0.02)), colors, layers };
}

function simplify(p: Polyline, tol: number): Polyline {
  if (p.length < 3) return p;
  const keep = new Uint8Array(p.length);
  keep[0] = keep[p.length - 1] = 1;
  const st: [number, number][] = [[0, p.length - 1]];
  while (st.length) {
    const [a, b] = st.pop()!;
    const dx = p[b][0] - p[a][0], dy = p[b][1] - p[a][1], L = Math.hypot(dx, dy);
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = L < 1e-6 ? Math.hypot(p[i][0] - p[a][0], p[i][1] - p[a][1]) : Math.abs(dx * (p[i][1] - p[a][1]) - dy * (p[i][0] - p[a][0])) / L;
      if (d > best) { best = d; bi = i; }
    }
    if (best > tol) { keep[bi] = 1; st.push([a, bi], [bi, b]); }
  }
  return p.filter((_, i) => keep[i]);
}
