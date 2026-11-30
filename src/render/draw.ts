// Draws sketch layers onto any 2D canvas context. Shared by preview, raster export and video.
import type { LayerData, Polyline, SheetSpec } from "../model";

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface View {
  scale: number; // px per mm
  ox: number; // px offset of sheet origin
  oy: number;
}

export interface Bbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const bboxCache = new WeakMap<Polyline, Bbox>();
export function bbox(p: Polyline): Bbox {
  let b = bboxCache.get(p);
  if (b) return b;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  b = { x0, y0, x1, y1 };
  bboxCache.set(p, b);
  return b;
}

/** Paint paper and all layers. `clip` (in mm) skips paths outside it. */
export function drawSheet(
  ctx: Ctx2D,
  sheet: SheetSpec,
  layers: LayerData[],
  v: View,
  opts: { clip?: Bbox; minWidthPx?: number; paper?: boolean } = {},
) {
  if (opts.paper !== false) {
    ctx.fillStyle = sheet.paper;
    ctx.fillRect(v.ox, v.oy, sheet.w * v.scale, sheet.h * v.scale);
  }
  for (const l of layers) drawLayer(ctx, l, v, opts);
}

export function drawLayer(ctx: Ctx2D, l: LayerData, v: View, opts: { clip?: Bbox; minWidthPx?: number } = {}) {
  ctx.strokeStyle = l.color;
  ctx.lineWidth = Math.max(opts.minWidthPx ?? 0, l.width * v.scale);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const c = opts.clip;
  const pad = l.width;
  ctx.beginPath();
  let n = 0;
  for (const p of l.paths) {
    if (c) {
      const b = bbox(p);
      if (b.x1 < c.x0 - pad || b.x0 > c.x1 + pad || b.y1 < c.y0 - pad || b.y0 > c.y1 + pad) continue;
    }
    ctx.moveTo(v.ox + p[0][0] * v.scale, v.oy + p[0][1] * v.scale);
    for (let i = 1; i < p.length; i++) ctx.lineTo(v.ox + p[i][0] * v.scale, v.oy + p[i][1] * v.scale);
    if (++n % 400 === 0) {
      ctx.stroke();
      ctx.beginPath();
    }
  }
  ctx.stroke();
}

/** Draw part of a path: from the start up to `len` mm. Returns the end point. */
export function drawPartial(ctx: Ctx2D, p: Polyline, len: number, v: View): [number, number] {
  ctx.beginPath();
  ctx.moveTo(v.ox + p[0][0] * v.scale, v.oy + p[0][1] * v.scale);
  let acc = 0;
  let end: [number, number] = p[0];
  for (let i = 1; i < p.length; i++) {
    const d = Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    if (acc + d >= len) {
      const t = d > 0 ? (len - acc) / d : 0;
      end = [p[i - 1][0] + (p[i][0] - p[i - 1][0]) * t, p[i - 1][1] + (p[i][1] - p[i - 1][1]) * t];
      ctx.lineTo(v.ox + end[0] * v.scale, v.oy + end[1] * v.scale);
      ctx.stroke();
      return end;
    }
    acc += d;
    end = p[i];
    ctx.lineTo(v.ox + p[i][0] * v.scale, v.oy + p[i][1] * v.scale);
  }
  ctx.stroke();
  return end;
}
