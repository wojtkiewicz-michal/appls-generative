// Print-track rendering (simulated media) and plot-track conversion.
import type { ColourMode, LayerData, Polyline, PrintSettings, SheetSpec } from "../model";
import type { Bbox, View } from "../render/draw";
import { bbox } from "../render/draw";
import { mulberry32 } from "../runtime/noise";
import { BRUSHES, PALETTES, getBrush, type BrushDef } from "./library";
import { bristles, dashes, deform, gauss, handDrawn, length, nibRibbon, plotGeometry, plotNib, resample, ribbon, ribbonPolygon, rngFor } from "./geometry";

type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export const EMPTY_PRINT: PrintSettings = { brush: {}, colour: {}, custom: {} };

// ------------------------------------------------------------------ colours

export function paletteById(id?: string): string[] {
  if (id?.startsWith("custom:")) return id.slice(7).split(",");
  return (PALETTES.find((p) => p.id === id) ?? PALETTES[0]).colors;
}
function weightsFor(id?: string, n = 5): number[] {
  return PALETTES.find((p) => p.id === id)?.weights ?? Array(n).fill(1);
}

/** One colour per path, following the layer's colour mode. */
export function pathColours(l: LayerData, mode?: ColourMode): string[] {
  if (!mode || mode.mode === "single") return l.paths.map(() => l.color);
  if (mode.mode === "code") return l.paths.map((_, i) => l.colors?.[i] ?? l.color);
  const cols = paletteById(mode.palette);
  const w = weightsFor(mode.palette, cols.length);
  const total = w.reduce((a, b) => a + b, 0);
  const r = mulberry32(mode.seed ?? 412);
  if (mode.dist === "position") {
    let x0 = Infinity, x1 = -Infinity;
    for (const p of l.paths) { const b = bbox(p); x0 = Math.min(x0, b.x0); x1 = Math.max(x1, b.x1); }
    return l.paths.map((p) => {
      const b = bbox(p);
      const u = ((b.x0 + b.x1) / 2 - x0) / Math.max(1e-6, x1 - x0);
      return cols[Math.min(cols.length - 1, Math.floor(u * cols.length))];
    });
  }
  if (mode.dist === "length") {
    const lens = l.paths.map((p) => length(p));
    const sorted = [...lens].sort((a, b) => a - b);
    return lens.map((L) => cols[Math.min(cols.length - 1, Math.floor((sorted.indexOf(L) / lens.length) * cols.length))]);
  }
  return l.paths.map(() => {
    let x = r() * total;
    for (let i = 0; i < cols.length; i++) { x -= w[i]; if (x <= 0) return cols[i]; }
    return cols[cols.length - 1];
  });
}

export function layerBrush(l: LayerData, print?: PrintSettings): BrushDef {
  return getBrush(print?.brush[l.name] ?? l.brush ?? defaultBrushFor(l.width), print?.custom);
}

function defaultBrushFor(width: number): string {
  // plain pens: closest line weight so the print matches the pen
  let best = BRUSHES[0];
  for (const b of BRUSHES) if (b.kind === "line" && !b.dash && !b.p.wobble && Math.abs((b.p.width ?? 0) - width) < Math.abs((best.p.width ?? 0) - width)) best = b;
  return best.id;
}

// ------------------------------------------------------------------ plot conversion

/**
 * What the pen plotter draws: brushes become real lines, and each colour gets its own pen layer.
 */
export function plotLayers(layers: LayerData[], print?: PrintSettings): LayerData[] {
  const out: LayerData[] = [];
  layers.forEach((l, li) => {
    const b = print?.brush[l.name] || l.brush ? layerBrush(l, print) : null;
    const cols = pathColours(l, print?.colour[l.name]);
    const byColour = new Map<string, Polyline[]>();
    l.paths.forEach((p, i) => {
      const geo = b ? plotGeometry(p, b, rngFor(li, i, 7)) : [p];
      const c = cols[i];
      if (!byColour.has(c)) byColour.set(c, []);
      byColour.get(c)!.push(...geo);
    });
    const width = b ? plotNib(b, l.width) : l.width;
    const many = byColour.size > 1;
    let k = 0;
    for (const [c, paths] of byColour) out.push({ name: many ? `${l.name} ${++k}` : l.name, color: c, width, paths });
  });
  return out;
}

// ------------------------------------------------------------------ print rendering

function stroke(ctx: Ctx2D, p: Polyline, v: View) {
  ctx.beginPath();
  ctx.moveTo(v.ox + p[0][0] * v.scale, v.oy + p[0][1] * v.scale);
  for (let i = 1; i < p.length; i++) ctx.lineTo(v.ox + p[i][0] * v.scale, v.oy + p[i][1] * v.scale);
}
function fillPoly(ctx: Ctx2D, poly: Polyline, v: View) {
  stroke(ctx, poly, v);
  ctx.closePath();
}

const cache = new WeakMap<Polyline, Map<string, unknown>>();
function cached<T>(p: Polyline, key: string, make: () => T): T {
  let m = cache.get(p);
  if (!m) cache.set(p, (m = new Map()));
  if (!m.has(key)) m.set(key, make());
  return m.get(key) as T;
}

export interface StrokeOpts {
  paper: string;
  minPx?: number;
  alpha?: number; // extra fade (animation)
  widthScale?: number; // build-up animation
}

/** Draw one path with a brush onto a canvas. Seeded, so it looks the same at every resolution. */
export function drawBrushStroke(ctx: Ctx2D, p: Polyline, b: BrushDef, color: string, v: View, seed: [number, number], o: StrokeOpts) {
  const key = b.id + JSON.stringify(b.p);
  const k = v.scale;
  const alpha = (b.p.opacity ?? 1) * (o.alpha ?? 1);
  const ws = o.widthScale ?? 1;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.globalAlpha = alpha;
  switch (b.kind) {
    case "line": {
      const lines = cached(p, key, () => {
        const l = handDrawn(p, b, rngFor(seed[0], seed[1], 1));
        return b.dash ? l.flatMap((q) => dashes(q, b.dash!)) : l;
      });
      ctx.lineWidth = Math.max(o.minPx ?? 0, (b.p.width ?? 0.3) * k * ws);
      for (const q of lines) { stroke(ctx, q, v); ctx.stroke(); }
      break;
    }
    case "ribbon":
    case "nib": {
      const poly = cached(p, key, () => ribbonPolygon(b.kind === "nib" ? nibRibbon(p, b) : ribbon(p, b)));
      fillPoly(ctx, poly, v);
      ctx.fill();
      break;
    }
    case "dry": {
      const lines = cached(p, key, () => bristles(p, b, rngFor(seed[0], seed[1], 2)));
      ctx.lineWidth = Math.max(o.minPx ?? 0.5, ((b.p.width ?? 4) / (b.p.bristles ?? 40)) * 1.35 * k * ws);
      for (const q of lines) { stroke(ctx, q, v); ctx.stroke(); }
      break;
    }
    case "charcoal": {
      const w = b.p.width ?? 3;
      const grain = b.p.grain ?? 0.5;
      const passes = cached(p, key, () => {
        const r = rngFor(seed[0], seed[1], 3);
        const base = handDrawn(p, { ...b, p: { ...b.p, wobble: w * 0.12, wobbleLen: 20 } }, r)[0];
        return Array.from({ length: 9 }, () => {
          const off = gauss(r) * w * 0.22;
          const q = resample(base, 1);
          const res: Polyline = q.map((pt, i) => {
            const a = q[Math.max(0, i - 1)], c = q[Math.min(q.length - 1, i + 1)];
            const dx = c[0] - a[0], dy = c[1] - a[1], n = Math.hypot(dx, dy) || 1;
            return [pt[0] - (dy / n) * off, pt[1] + (dx / n) * off];
          });
          const dash = Array.from({ length: 12 }, (_, i) => (i % 2 ? 0.05 + r() * 0.9 * grain : 0.3 + r() * 1.6));
          return { line: res, dash };
        });
      });
      const soft = b.p.softness ?? 0;
      ctx.globalAlpha = alpha * 0.26;
      ctx.lineWidth = w * 0.5 * k * ws;
      ctx.lineCap = "butt";
      if (soft > 0) { ctx.shadowColor = color; ctx.shadowBlur = soft * w * 0.7 * k; }
      for (const ps of passes) {
        ctx.setLineDash(ps.dash.map((d) => d * k));
        stroke(ctx, ps.line, v);
        ctx.stroke();
      }
      ctx.setLineDash([]);
      break;
    }
    case "sumi": {
      const poly = cached(p, key, () => ribbonPolygon(ribbon(p, b)));
      const bleed = b.p.bleed ?? 1;
      if (bleed > 0) { ctx.shadowColor = color; ctx.shadowBlur = bleed * k * 2; }
      fillPoly(ctx, poly, v);
      ctx.fill();
      ctx.shadowBlur = 0;
      ctx.globalAlpha = alpha * 0.35;
      ctx.fill(); // denser core
      break;
    }
    case "wash": {
      const g = cached(p, key, () => {
        const r = rngFor(seed[0], seed[1], 4);
        const w = b.p.width ?? 9;
        const rb = ribbon(p, { ...b, p: { ...b.p, profile: 0, side: 0 } }, (t) => w * Math.pow(Math.sin(Math.PI * Math.min(0.995, Math.max(0.005, t))), 0.25));
        let poly = ribbonPolygon(rb);
        // fewer, larger edges so deformation reads as watercolour, not noise
        const per = poly.reduce((a, q, i) => (i ? a + Math.hypot(q[0] - poly[i - 1][0], q[1] - poly[i - 1][1]) : 0), 0);
        const target = Math.max(12, Math.min(80, Math.round(per / Math.max(1.5, w * 0.6))));
        const step = Math.max(1, Math.floor(poly.length / target));
        poly = poly.filter((_, i) => i % step === 0);
        const variance = b.p.variance ?? 0.5;
        const base = deform(poly, 1, variance, r);
        const layers = Array.from({ length: Math.round(b.p.layers ?? 16) }, () => deform(base, 2, variance * 0.6, r));
        const L = length(p);
        const nb = Math.round(b.p.blooms ?? 0);
        const blooms = Array.from({ length: nb }, (_, i) => {
          const t = (i + 0.5) / nb + (r() - 0.5) * 0.15;
          const q = resample(p, Math.max(0.5, L / 100));
          const c = q[Math.min(q.length - 1, Math.max(0, Math.floor(t * q.length)))];
          const rad = w * (b.p.bloomSize ?? 0.8) * 0.5 * (0.8 + 0.4 * r());
          const circ: Polyline = Array.from({ length: 24 }, (_, j) => {
            const a = (j / 24) * Math.PI * 2;
            return [c[0] + rad * Math.cos(a), c[1] + rad * Math.sin(a)];
          });
          return { c, rad, rim: deform(circ, 2, 0.12, r) };
        });
        const gran = b.p.granulation ?? 0;
        const dots: Polyline = [];
        if (gran > 0) {
          const bb = bbox(base);
          const n = Math.min(4000, Math.round((bb.x1 - bb.x0) * (bb.y1 - bb.y0) * gran * 0.8));
          for (let i = 0; i < n; i++) dots.push([bb.x0 + r() * (bb.x1 - bb.x0), bb.y0 + r() * (bb.y1 - bb.y0)]);
        }
        return { base, layers, blooms, dots };
      });
      const n = g.layers.length;
      const a = Math.min(1, (alpha * 2.4) / n);
      const edge = b.p.edge ?? 0.5;
      ctx.lineWidth = Math.max(0.6, 0.22 * k);
      for (const poly of g.layers) {
        ctx.globalAlpha = a;
        fillPoly(ctx, poly, v);
        ctx.fill();
        if (edge > 0) {
          ctx.globalAlpha = a * edge * 1.6;
          ctx.stroke();
        }
      }
      if (g.blooms.length || g.dots.length) {
        ctx.save();
        fillPoly(ctx, g.base, v);
        ctx.clip();
        for (const bl of g.blooms) {
          ctx.globalAlpha = 0.5 * alpha;
          ctx.fillStyle = o.paper;
          ctx.shadowColor = o.paper;
          ctx.shadowBlur = bl.rad * 0.9 * k;
          ctx.beginPath();
          ctx.arc(v.ox + bl.c[0] * k, v.oy + bl.c[1] * k, bl.rad * 0.75 * k, 0, Math.PI * 2);
          ctx.fill();
          ctx.shadowBlur = 0;
          ctx.globalAlpha = 0.28 * alpha;
          ctx.strokeStyle = color;
          ctx.lineWidth = Math.max(0.6, 0.35 * k);
          fillPoly(ctx, bl.rim, v);
          ctx.stroke();
        }
        if (g.dots.length) {
          ctx.globalAlpha = 0.18 * alpha;
          ctx.fillStyle = color;
          const d = Math.max(0.6, 0.12 * k);
          for (const [x, y] of g.dots) ctx.fillRect(v.ox + x * k, v.oy + y * k, d, d);
        }
        ctx.restore();
      }
      break;
    }
  }
  ctx.restore();
}

/** Render all layers with their brushes and colour modes. */
export function drawPrint(ctx: Ctx2D, sheet: SheetSpec, layers: LayerData[], print: PrintSettings | undefined, v: View, opts: { clip?: Bbox; paper?: boolean; minPx?: number } = {}) {
  if (opts.paper !== false) {
    ctx.fillStyle = sheet.paper;
    ctx.fillRect(v.ox, v.oy, sheet.w * v.scale, sheet.h * v.scale);
  }
  layers.forEach((l, li) => {
    const b = layerBrush(l, print);
    const cols = pathColours(l, print?.colour[l.name]);
    const pad = (b.p.width ?? 1) * 1.5 + (b.p.wobble ?? 0) * 2 + (b.p.bleed ?? 0) * 3 + (b.p.overshoot ?? 0) + 2;
    l.paths.forEach((p, i) => {
      if (opts.clip) {
        const bb = bbox(p);
        const c = opts.clip;
        if (bb.x1 < c.x0 - pad || bb.x0 > c.x1 + pad || bb.y1 < c.y0 - pad || bb.y0 > c.y1 + pad) return;
      }
      drawBrushStroke(ctx, p, b, cols[i], v, [li, i], { paper: sheet.paper, minPx: opts.minPx });
    });
  });
}
