// Brush geometry in millimetres: hand-drawn imperfections, dashes, width profiles,
// bristles and the conversion of brushes into lines a pen plotter can draw.
import type { Polyline, Pt } from "../model";
import { mulberry32 } from "../runtime/noise";
import type { BrushDef } from "./library";

export type Rng = () => number;
export const rngFor = (a: number, b: number, c = 0) => mulberry32((a * 73856093) ^ (b * 19349663) ^ (c * 83492791) ^ 0x5bd1e995);

export function gauss(r: Rng) {
  const u = 1 - r();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * r());
}

/** 1D smooth value noise in [-1, 1] at position x (in units of its wavelength). */
export function noise1(r: Rng, count: number): (x: number) => number {
  const knots = Array.from({ length: count + 3 }, () => r() * 2 - 1);
  return (x) => {
    const i = Math.max(0, Math.min(count + 1, Math.floor(x)));
    const f = x - Math.floor(x);
    const t = (1 - Math.cos(f * Math.PI)) / 2;
    return knots[i] * (1 - t) + knots[i + 1] * t;
  };
}

export function length(p: Polyline) {
  let L = 0;
  for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return L;
}

export function resample(p: Polyline, step: number): Polyline {
  if (p.length < 2) return p.slice();
  const out: Polyline = [p[0]];
  let carry = 0;
  for (let i = 1; i < p.length; i++) {
    const [x0, y0] = p[i - 1];
    const [x1, y1] = p[i];
    const d = Math.hypot(x1 - x0, y1 - y0);
    if (d === 0) continue;
    let t = step - carry;
    while (t <= d) {
      out.push([x0 + ((x1 - x0) * t) / d, y0 + ((y1 - y0) * t) / d]);
      t += step;
    }
    carry = d - (t - step);
  }
  const last = p[p.length - 1];
  const e = out[out.length - 1];
  if (Math.hypot(e[0] - last[0], e[1] - last[1]) > step * 0.2) out.push(last);
  return out;
}

export function normals(p: Polyline): Pt[] {
  return p.map((_, i) => {
    const a = p[Math.max(0, i - 1)];
    const b = p[Math.min(p.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const n = Math.hypot(dx, dy) || 1;
    return [-dy / n, dx / n];
  });
}

/** Hand-drawn imperfections: wobble, tremor, overshoot, multiple passes and pen skips. */
export function handDrawn(p: Polyline, b: BrushDef, r: Rng): Polyline[] {
  const { wobble = 0, wobbleLen = 40, tremor = 0, passes = 1, overshoot = 0, skips = 0, passGap = 0 } = b.p;
  if (!wobble && !tremor && passes <= 1 && !overshoot && !skips) return [p];
  const L = length(p);
  if (L < 0.2) return [p];
  const step = Math.max(0.25, Math.min(1, wobbleLen / 10));
  let q = resample(p, step);
  if (overshoot > 0 && q.length > 1) {
    const ext = (a: Pt, b2: Pt, d: number): Pt => {
      const dx = a[0] - b2[0], dy = a[1] - b2[1], n = Math.hypot(dx, dy) || 1;
      return [a[0] + (dx / n) * d, a[1] + (dy / n) * d];
    };
    const d0 = overshoot * (0.4 + 0.6 * r());
    const d1 = overshoot * (0.4 + 0.6 * r());
    q = [ext(q[0], q[1], d0), ...q, ext(q[q.length - 1], q[q.length - 2], d1)];
  }
  const n = normals(q);
  const out: Polyline[] = [];
  for (let k = 0; k < passes; k++) {
    const nz = noise1(r, Math.ceil(L / wobbleLen) + 2);
    const off0 = passGap ? (k - (passes - 1) / 2) * passGap : (k ? gauss(r) * wobble * 0.6 : 0);
    let s = 0;
    const line: Polyline = q.map((pt, i) => {
      if (i) s += Math.hypot(pt[0] - q[i - 1][0], pt[1] - q[i - 1][1]);
      const o = off0 + nz(s / wobbleLen) * wobble + (tremor ? gauss(r) * tremor : 0);
      return [pt[0] + n[i][0] * o, pt[1] + n[i][1] * o];
    });
    if (skips > 0) {
      // break the line where the pen skips: gaps of 0.6-2 mm
      let cur: Polyline = [];
      let gap = 0;
      const prob = (skips / 1000) * step;
      for (let i = 0; i < line.length; i++) {
        if (gap > 0) { gap -= step; continue; }
        if (i > 2 && r() < prob) {
          if (cur.length > 1) out.push(cur);
          cur = [];
          gap = 0.6 + r() * 1.4;
          continue;
        }
        cur.push(line[i]);
      }
      if (cur.length > 1) out.push(cur);
    } else out.push(line);
  }
  return out;
}

/** Split a line into dashes (pattern in mm). */
export function dashes(p: Polyline, pattern: number[], phase = 0): Polyline[] {
  const out: Polyline[] = [];
  let idx = 0;
  let left = pattern[0] - phase;
  let on = true;
  let cur: Polyline = [p[0]];
  for (let i = 1; i < p.length; i++) {
    let [x0, y0] = p[i - 1];
    const [x1, y1] = p[i];
    let d = Math.hypot(x1 - x0, y1 - y0);
    while (d > 0) {
      if (left >= d) {
        left -= d;
        if (on) cur.push([x1, y1]);
        d = 0;
      } else {
        const t = left / d;
        const x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t;
        if (on) {
          cur.push([x, y]);
          if (cur.length === 1) cur.push([x + 0.01, y]);
          out.push(cur);
        } else cur = [[x, y]];
        d -= left;
        x0 = x;
        y0 = y;
        on = !on;
        idx = (idx + 1) % pattern.length;
        left = pattern[idx];
      }
    }
  }
  if (on && cur.length > 1) out.push(cur);
  return out;
}

/** Width profile at t (0..1) along the stroke, as a fraction of full width. */
export function profile(kind: number, t: number, waves = 4): number {
  const s = Math.sin(Math.PI * t);
  switch (kind) {
    case 1: return Math.pow(s, 0.8);
    case 2: return s;
    case 3: return (0.25 + 0.75 * (0.5 + 0.5 * Math.sin(2 * Math.PI * t * waves - Math.PI / 2))) * Math.pow(s, 0.5);
    case 4: return (0.2 + 0.45 * (0.5 + 0.5 * Math.sin(2 * Math.PI * t * 3)) + 0.35 * (0.5 + 0.5 * Math.sin(2 * Math.PI * t * 11 + 1))) * Math.pow(s, 0.4);
    case 5: return Math.pow(t, 1.6) * Math.pow(Math.min(1, (1 - t) / 0.08), 0.6);
    case 6: return Math.pow(Math.min(1, t / 0.08) * (1 - 0.3 * t) * Math.min(1, (1 - t) / 0.16), 0.7);
    default: return 1;
  }
}

export interface Ribbon {
  center: Polyline;
  left: number[]; // offset of the left edge (mm, along +normal)
  right: number[]; // offset of the right edge (mm, along -normal)
  n: Pt[];
}

/** Variable-width ribbon around a centreline. Width can sit on one side only. */
export function ribbon(p: Polyline, b: BrushDef, widthFn?: (t: number, i: number, q: Polyline) => number): Ribbon {
  const { width = 1, profile: prof = 0, waves = 4, side = 0, minWidth = 0 } = b.p;
  const q = resample(p, Math.max(0.15, Math.min(0.8, width / 4)));
  const n = normals(q);
  const L = length(q) || 1;
  const left: number[] = [];
  const right: number[] = [];
  let s = 0;
  for (let i = 0; i < q.length; i++) {
    if (i) s += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
    const t = s / L;
    const w = Math.max(minWidth, widthFn ? widthFn(t, i, q) : width * profile(prof, t, waves));
    if (side > 0) { left.push(w); right.push(0.02); }
    else if (side < 0) { left.push(0.02); right.push(w); }
    else { left.push(w / 2); right.push(w / 2); }
  }
  return { center: q, left, right, n };
}

/** Broad-nib width: depends on stroke direction against the nib angle. */
export function nibRibbon(p: Polyline, b: BrushDef): Ribbon {
  const a = ((b.p.nibAngle ?? -40) * Math.PI) / 180;
  return ribbon(p, b, (_t, i, q) => {
    const j = Math.min(q.length - 1, i + 1), k = Math.max(0, i - 1);
    const phi = Math.atan2(q[j][1] - q[k][1], q[j][0] - q[k][0]);
    return (b.p.width ?? 3) * Math.abs(Math.sin(phi - a));
  });
}

export function ribbonPolygon(r: Ribbon): Polyline {
  const L: Polyline = r.center.map((c, i) => [c[0] + r.n[i][0] * r.left[i], c[1] + r.n[i][1] * r.left[i]]);
  const R: Polyline = r.center.map((c, i) => [c[0] - r.n[i][0] * r.right[i], c[1] - r.n[i][1] * r.right[i]]);
  return L.concat(R.reverse());
}

/** Fill a ribbon with lines running along the stroke (best for pens): contour hatching. */
export function ribbonHatch(r: Ribbon, spacing: number): Polyline[] {
  const maxL = Math.max(...r.left);
  const maxR = Math.max(...r.right);
  const out: Polyline[] = [];
  for (let o = -maxR + spacing / 2; o <= maxL; o += spacing) {
    let cur: Polyline = [];
    for (let i = 0; i < r.center.length; i++) {
      const inside = o <= r.left[i] && o >= -r.right[i];
      if (inside) cur.push([r.center[i][0] + r.n[i][0] * o, r.center[i][1] + r.n[i][1] * o]);
      else if (cur.length) { if (cur.length > 1) out.push(cur); cur = []; }
    }
    if (cur.length > 1) out.push(cur);
  }
  // outline so the edge reads crisply
  out.push(ribbonPolygon(r).concat([ribbonPolygon(r)[0]]));
  return out;
}

/** Bristle lines for dry brushes, with gaps where the brush runs dry. */
export function bristles(p: Polyline, b: BrushDef, r: Rng): Polyline[] {
  const { width = 4, bristles: count = 40, dryness = 0.3, fade = 0.5, split = 0, scrub = 0 } = b.p;
  let base = p;
  if (scrub > 0) {
    // scrubbing: a zigzag that travels along the line
    const q = resample(p, 0.25);
    const n = normals(q);
    let ph = 0;
    base = q.map((pt, i) => {
      ph += (2 * Math.PI * 0.25) / (scrub * (0.8 + 0.4 * r()));
      const o = Math.sin(ph) * scrub;
      return [pt[0] + n[i][0] * o, pt[1] + n[i][1] * o];
    });
  }
  const q = resample(base, 0.3);
  const n = normals(q);
  const L = length(q) || 1;
  const out: Polyline[] = [];
  for (let k = 0; k < count; k++) {
    let u = count > 1 ? k / (count - 1) - 0.5 : 0;
    if (split && Math.abs(u) < 0.1) continue;
    u += (r() - 0.5) * (0.6 / count);
    const nz = noise1(r, Math.ceil(L / 6) + 2);
    let cur: Polyline = [];
    let s = 0;
    for (let i = 0; i < q.length; i++) {
      if (i) s += Math.hypot(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
      const t = s / L;
      const w = width * Math.pow(Math.sin(Math.PI * Math.min(1, Math.max(0.02, t * 1.02))), 0.3);
      const ink = nz(s / 6) * 0.9 + 1 - dryness * 2 - fade * 2.2 * Math.pow(t, 1.4);
      if (ink > 0) cur.push([q[i][0] + n[i][0] * u * w, q[i][1] + n[i][1] * u * w]);
      else if (cur.length) { if (cur.length > 1) out.push(cur); cur = []; }
    }
    if (cur.length > 1) out.push(cur);
  }
  return out;
}

/** Everything a pen plotter will draw for one path with this brush. */
export function plotGeometry(p: Polyline, b: BrushDef, r: Rng): Polyline[] {
  const lines = handDrawn(p, b, r);
  if (b.kind === "line") return b.dash ? lines.flatMap((l) => dashes(l, b.dash!)) : lines;
  if (b.plot === "fill") {
    const rb = b.kind === "nib" ? nibRibbon(p, b) : ribbon(p, b);
    return ribbonHatch(rb, b.p.hatch ?? 0.3);
  }
  if (b.plot === "bristles") return bristles(p, b, r);
  return lines; // print-only brushes plot as their centreline
}

/** Nib width used when drawing the plot geometry. */
export function plotNib(b: BrushDef, penWidth: number): number {
  if (b.kind === "line") return b.p.width ?? penWidth;
  if (b.plot === "bristles") return Math.max(0.1, Math.min(0.35, (b.p.width ?? 4) / (b.p.bristles ?? 40)));
  if (b.plot === "fill") return Math.max(0.1, b.p.hatch ?? 0.3);
  return penWidth;
}

/** Midpoint-displacement deformation of a closed polygon (watercolour edges). */
export function deform(poly: Polyline, depth: number, variance: number, r: Rng): Polyline {
  let pts = poly;
  for (let d = 0; d < depth; d++) {
    const nxt: Polyline = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      nxt.push(a, [(a[0] + b[0]) / 2 + gauss(r) * variance * L * 0.35, (a[1] + b[1]) / 2 + gauss(r) * variance * L * 0.35]);
    }
    pts = nxt;
  }
  return pts;
}
