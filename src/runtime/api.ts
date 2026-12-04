// The sketch API exposed to user code as the module 'appls'.
// Everything is in millimetres. Runs inside the sketch worker.

import type { LayerData, LayerStyle, ParamDef, ParamValue, Polyline, Pt, SheetSpec } from "../model";
import { makeNoise2, mulberry32 } from "./noise";
import type { AssetPayload } from "../assets";
import { FONT_NAMES, ImageSampler, placeRect, textPaths, textWidth, type FitOpts, type TextOpts } from "./inputs";
import type { Guide } from "../model";

interface RunContext {
  values: Record<string, ParamValue>;
  defs: ParamDef[];
  log: string[];
  guides: Guide[];
  usesTime: boolean;
}
let ctx: RunContext | null = null;
let assets = new Map<string, AssetPayload>();
const samplers = new Map<string, { rect: string; s: ImageSampler }>();

export function setAssets(list: AssetPayload[]) {
  assets = new Map(list.map((a) => [a.name, a]));
  samplers.clear();
}

export function beginRun(values: Record<string, ParamValue>): RunContext {
  ctx = { values, defs: [], log: [], guides: [], usesTime: false };
  return ctx;
}

// Values kept between runs of the same code in this worker (s.memo), so a Motion animation can build its
// heavy geometry once and only redo the part that changes with time. Cleared whenever the code changes.
const memoStore = new Map<string, unknown>();
const MEMO_MAX = 6;
export function clearMemo() {
  memoStore.clear();
}

function findAsset(name: string, kind: AssetPayload["kind"]): AssetPayload {
  const a = name ? assets.get(name) : [...assets.values()].find((x) => x.kind === kind);
  if (!a) {
    const what = kind === "image" ? "an image" : kind === "svg" ? "an SVG drawing" : "a data file";
    throw new Error(name ? `No asset called '${name}'. Add it in Assets, or check the name.` : `Add ${what} in Assets first.`);
  }
  if (a.kind !== kind) throw new Error(`'${name}' is not ${kind === "image" ? "an image" : kind === "svg" ? "an SVG" : "a data file"}.`);
  return a;
}

// ---------------------------------------------------------------- params

export interface ParamOpts {
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

/** Declare a parameter. Numbers become sliders, booleans toggles, '#rrggbb' strings colour pickers. */
export function param<T extends ParamValue>(name: string, def: T, opts: ParamOpts = {}): T {
  if (!ctx) throw new Error("param() must be called inside sketch()");
  const kind: ParamDef["kind"] =
    typeof def === "boolean" ? "boolean" : typeof def === "string" ? (/^#[0-9a-f]{3,8}$/i.test(def) ? "color" : "asset") : "number";
  if (!ctx.defs.find((d) => d.name === name)) {
    const d: ParamDef = { name, kind, default: def };
    if (kind === "number") {
      const n = def as number;
      d.min = opts.min ?? 0;
      d.max = opts.max ?? (n > 1 ? n * 2 : 1);
      d.step = opts.step ?? (d.max - d.min) / 200;
      d.unit = opts.unit;
    }
    ctx.defs.push(d);
  }
  const v = ctx.values[name];
  return (v === undefined || typeof v !== typeof def ? def : v) as T;
}

// ---------------------------------------------------------------- sketch

export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SketchOptions {
  layers?: Record<string, Partial<LayerStyle> & { brush?: string }>;
}

export type SketchFn = (s: Sketch) => void;
export interface SketchDef {
  __appls: true;
  opts: SketchOptions;
  fn: SketchFn;
}

export function sketch(a: SketchOptions | SketchFn, b?: SketchFn): SketchDef {
  if (typeof a === "function") return { __appls: true, opts: {}, fn: a };
  return { __appls: true, opts: a ?? {}, fn: b! };
}

const DEFAULT_COLORS = ["#1c1b19", "#2b3f73", "#9a4a3a", "#b88a3e", "#2f6f6a", "#5a2e22"];

export interface PathMeta {
  /** Animation order key, used by the "Custom key" order. */
  key?: number;
  /** Colour for this path (used when the layer's colour mode is "From code"). */
  color?: string;
}

export class Layer {
  paths: Polyline[] = [];
  keys: (number | undefined)[] = [];
  colors: (string | undefined)[] = [];
  constructor(public name: string, public style: LayerStyle & { brush?: string }) {}
  add(p: Polyline | Polyline[], meta: PathMeta = {}): this {
    if (!p || p.length === 0) return this;
    const push = (q: Polyline) => {
      if (q.length < 2) return;
      this.paths.push(q);
      this.keys.push(meta.key);
      this.colors.push(meta.color);
    };
    if (Array.isArray(p[0]) && Array.isArray((p[0] as unknown as Pt[])[0])) for (const q of p as Polyline[]) push(q);
    else push(p as Polyline);
    return this;
  }
}

export class Sketch {
  readonly w: number;
  readonly h: number;
  readonly margin: number;
  /** Drawable area inside the margin. */
  readonly bounds: Bounds;
  /** The whole sheet. */
  readonly sheet: Bounds;
  readonly seed: number;
  /** True while the Animate track renders a Motion animation (the sketch runs once per frame). */
  readonly motion: boolean;
  private _time: number;
  private rand: () => number;
  private n2: (x: number, y: number) => number;
  layers = new Map<string, Layer>();

  constructor(spec: SheetSpec, seed: number, private defaults: Record<string, Partial<LayerStyle>>, time = 0, motion = false) {
    this._time = time;
    this.motion = motion;
    this.w = spec.w;
    this.h = spec.h;
    this.margin = spec.margin;
    this.sheet = { x: 0, y: 0, w: spec.w, h: spec.h };
    this.bounds = { x: spec.margin, y: spec.margin, w: spec.w - 2 * spec.margin, h: spec.h - 2 * spec.margin };
    this.seed = seed;
    this.rand = mulberry32(seed);
    this.n2 = makeNoise2(mulberry32(seed ^ 0x9e3779b9));
  }

  /** Seconds into a Motion animation (Animate track › Motion). 0 for stills, plots and prints. */
  get time(): number {
    if (ctx) ctx.usesTime = true;
    return this._time;
  }

  /**
   * Compute a value once and reuse it while the code, seed, sheet and key stay the same (kept in the sketch
   * worker between runs). Use it for heavy set-up in Motion sketches; put every parameter it depends on in the key.
   * Do not change the returned value in ways that depend on time.
   */
  memo<T>(key: string, make: () => T): T {
    const k = `${this.seed}|${this.w}x${this.h}+${this.margin}|${key}`;
    if (memoStore.has(k)) {
      const v = memoStore.get(k);
      memoStore.delete(k);
      memoStore.set(k, v); // most recent last
      return v as T;
    }
    const v = make();
    memoStore.set(k, v);
    while (memoStore.size > MEMO_MAX) memoStore.delete(memoStore.keys().next().value as string);
    return v;
  }

  /** Random number in [0,1), or in [a,b). Seeded. */
  random(a?: number, b?: number): number {
    const r = this.rand();
    if (a === undefined) return r;
    if (b === undefined) return r * a;
    return a + r * (b - a);
  }
  randInt(a: number, b: number): number {
    return Math.floor(this.random(a, b + 1));
  }
  pick<T>(arr: T[]): T {
    return arr[Math.floor(this.rand() * arr.length)];
  }
  gauss(mean = 0, sd = 1): number {
    const u = 1 - this.rand();
    const v = this.rand();
    return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }
  /** Smooth seeded noise in roughly [-1,1]. */
  noise = (x: number, y: number): number => this.n2(x, y);

  layer(name: string, style: Partial<LayerStyle> & { brush?: string } = {}): Layer {
    let l = this.layers.get(name);
    if (!l) {
      const d = this.defaults[name] ?? {};
      const i = this.layers.size;
      l = new Layer(name, {
        color: style.color ?? d.color ?? DEFAULT_COLORS[i % DEFAULT_COLORS.length],
        width: style.width ?? d.width ?? 0.3,
        brush: style.brush ?? (d as { brush?: string }).brush,
      });
      this.layers.set(name, l);
    }
    return l;
  }

  /** Sample an image from Assets, placed over the sheet. Empty name = the first image. */
  image(name = "", o: FitOpts = {}): ImageSampler {
    const a = findAsset(name, "image") as Extract<AssetPayload, { kind: "image" }>;
    const rect = placeRect(a.w, a.h, o.area ?? this.bounds, o);
    const key = a.name;
    const rk = JSON.stringify(rect);
    let entry = samplers.get(key);
    if (!entry || entry.rect !== rk) {
      entry = { rect: rk, s: new ImageSampler(a, rect) };
      samplers.set(key, entry);
    }
    ctx?.guides.push({ name: a.name, ...rect });
    return entry.s;
  }

  /** Linework from an SVG in Assets, in mm. Default: fitted whole and centred in the drawable area; fit 'none' keeps true size, centred. */
  svg(name = "", o: FitOpts = {}): { paths: Polyline[]; colors: string[]; layers: string[]; bounds: Bounds } {
    const a = findAsset(name, "svg") as Extract<AssetPayload, { kind: "svg" }>;
    const r = placeRect(a.w, a.h, o.area ?? this.bounds, o);
    const kx = r.w / a.w, ky = r.h / a.h;
    return {
      paths: a.paths.map((p) => p.map(([x, y]) => [r.x + x * kx, r.y + y * ky] as Pt)),
      colors: a.colors,
      layers: a.layers,
      bounds: r,
    };
  }

  /** Parsed contents of a CSV (rows as objects), JSON or text file in Assets. */
  data<T = unknown>(name = ""): T {
    return (findAsset(name, "data") as Extract<AssetPayload, { kind: "data" }>).value as T;
  }

  /** Single-stroke text (plots as one pen line). (x, y) is the left end of the baseline, in mm. */
  text(str: string, x: number, y: number, o: TextOpts = {}): Polyline[] {
    return textPaths(str, x, y, o);
  }
  textWidth(str: string, o: TextOpts = {}): number {
    return textWidth(str, o);
  }

  log(...a: unknown[]): void {
    ctx?.log.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" "));
  }

  toLayers(): LayerData[] {
    return [...this.layers.values()].map((l) => ({
      name: l.name,
      color: l.style.color,
      width: l.style.width,
      brush: l.style.brush,
      paths: l.paths,
      keys: l.keys.some((k) => k !== undefined) ? l.keys : undefined,
      colors: l.colors.some((c) => c !== undefined) ? l.colors : undefined,
    }));
  }
}

// ---------------------------------------------------------------- geometry

export const geom = {
  circle(cx: number, cy: number, r: number, n = 0): Polyline {
    const k = n || Math.max(24, Math.ceil((2 * Math.PI * r) / 1.5));
    const out: Polyline = [];
    for (let i = 0; i <= k; i++) {
      const t = (i / k) * Math.PI * 2;
      out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]);
    }
    return out;
  },
  rect(b: Bounds): Polyline {
    return [[b.x, b.y], [b.x + b.w, b.y], [b.x + b.w, b.y + b.h], [b.x, b.y + b.h], [b.x, b.y]];
  },
  length(p: Polyline): number {
    let L = 0;
    for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
    return L;
  },
  mid(p: Polyline): Pt {
    return p[Math.floor(p.length / 2)];
  },
  inCircle(p: Pt, cx: number, cy: number, r: number): boolean {
    return (p[0] - cx) ** 2 + (p[1] - cy) ** 2 < r * r;
  },
  inBounds(p: Pt, b: Bounds): boolean {
    return p[0] >= b.x && p[0] <= b.x + b.w && p[1] >= b.y && p[1] <= b.y + b.h;
  },
  /** Resample a polyline at a fixed spacing (mm). */
  resample(p: Polyline, spacing: number): Polyline {
    if (p.length < 2) return p.slice();
    const out: Polyline = [p[0]];
    let carry = 0;
    for (let i = 1; i < p.length; i++) {
      const [x0, y0] = p[i - 1];
      const [x1, y1] = p[i];
      const d = Math.hypot(x1 - x0, y1 - y0);
      let t = spacing - carry;
      while (t <= d) {
        out.push([x0 + ((x1 - x0) * t) / d, y0 + ((y1 - y0) * t) / d]);
        t += spacing;
      }
      carry = d - (t - spacing);
    }
    const last = p[p.length - 1];
    if (out[out.length - 1] !== last) out.push(last);
    return out;
  },
  /** Ramer-Douglas-Peucker simplification (tolerance in mm). */
  simplify(p: Polyline, tol = 0.1): Polyline {
    if (p.length < 3) return p.slice();
    const keep = new Uint8Array(p.length);
    keep[0] = keep[p.length - 1] = 1;
    const stack: [number, number][] = [[0, p.length - 1]];
    while (stack.length) {
      const [a, b] = stack.pop()!;
      const [ax, ay] = p[a];
      const [bx, by] = p[b];
      const dx = bx - ax;
      const dy = by - ay;
      const n = Math.hypot(dx, dy) || 1e-9;
      let best = -1;
      let bi = -1;
      for (let i = a + 1; i < b; i++) {
        // closed or near-closed span: fall back to distance from the start point
        const d = n < 1e-6 ? Math.hypot(p[i][0] - ax, p[i][1] - ay) : Math.abs(dx * (p[i][1] - ay) - dy * (p[i][0] - ax)) / n;
        if (d > best) { best = d; bi = i; }
      }
      if (best > tol) {
        keep[bi] = 1;
        stack.push([a, bi], [bi, b]);
      }
    }
    return p.filter((_, i) => keep[i]);
  },
  /** Parallel hatch lines across a rectangle at an angle (radians), spacing in mm. */
  hatch(b: Bounds, angle: number, spacing: number): Polyline[] {
    const out: Polyline[] = [];
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const R = Math.hypot(b.w, b.h) / 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    for (let o = -R; o <= R; o += spacing) {
      const p1: Pt = [cx - dy * o - dx * R, cy + dx * o - dy * R];
      const p2: Pt = [cx - dy * o + dx * R, cy + dx * o + dy * R];
      const c = clipSegment(p1, p2, b);
      if (c) out.push(c);
    }
    return out;
  },
};

function clipSegment(p1: Pt, p2: Pt, b: Bounds): Polyline | null {
  let t0 = 0;
  let t1 = 1;
  const dx = p2[0] - p1[0];
  const dy = p2[1] - p1[1];
  const tests: [number, number][] = [
    [-dx, p1[0] - b.x],
    [dx, b.x + b.w - p1[0]],
    [-dy, p1[1] - b.y],
    [dy, b.y + b.h - p1[1]],
  ];
  for (const [p, q] of tests) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) t0 = Math.max(t0, r);
      else t1 = Math.min(t1, r);
    }
  }
  if (t0 >= t1) return null;
  return [
    [p1[0] + dx * t0, p1[1] + dy * t0],
    [p1[0] + dx * t1, p1[1] + dy * t1],
  ];
}

// ---------------------------------------------------------------- lists (Grasshopper-style)

export const list = {
  range(n: number): number[] {
    return Array.from({ length: Math.max(0, Math.floor(n)) }, (_, i) => i);
  },
  /** Evenly divide a domain into n+1 values, like Grasshopper Range. */
  divide(a: number, b: number, n: number): number[] {
    return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
  },
  series(start: number, step: number, count: number): number[] {
    return Array.from({ length: count }, (_, i) => start + step * i);
  },
  remap(v: number, a0: number, a1: number, b0: number, b1: number): number {
    return b0 + ((v - a0) * (b1 - b0)) / (a1 - a0);
  },
  /** Longest-list matching: repeats the last item of the shorter list. */
  longest<A, B>(a: A[], b: B[]): [A, B][] {
    const n = Math.max(a.length, b.length);
    return Array.from({ length: n }, (_, i) => [a[Math.min(i, a.length - 1)], b[Math.min(i, b.length - 1)]]);
  },
  shortest<A, B>(a: A[], b: B[]): [A, B][] {
    const n = Math.min(a.length, b.length);
    return Array.from({ length: n }, (_, i) => [a[i], b[i]]);
  },
  cross<A, B>(a: A[], b: B[]): [A, B][] {
    return a.flatMap((x) => b.map((y) => [x, y] as [A, B]));
  },
};

// ---------------------------------------------------------------- fields and tracing

export type AngleField = (x: number, y: number) => number;

export const field = {
  /** Angle field from layered noise. scale: features per mm, curl: 0..1 amount of swirl. */
  angle(noise: (x: number, y: number) => number, o: { scale?: number; curl?: number; octaves?: number } = {}): AngleField {
    const sc = o.scale ?? 0.004;
    const curl = o.curl ?? 0.35;
    const oct = o.octaves ?? 2;
    return (x, y) => {
      let a = 0;
      let amp = 1;
      let f = sc;
      for (let i = 0; i < oct; i++) {
        a += noise(x * f + i * 17.3, y * f - i * 9.1) * amp;
        amp *= 0.5;
        f *= 2;
      }
      return a * Math.PI * (1 + curl * 2);
    };
  },
};

export const trace = {
  /** Follow a field from a start point in both directions. */
  line(f: AngleField, start: Pt, o: { step?: number; maxSteps?: number; bounds: Bounds }): Polyline {
    const step = o.step ?? 1;
    const max = o.maxSteps ?? 400;
    const pts: Polyline = [start];
    for (const dir of [1, -1]) {
      let [x, y] = start;
      const seg: Polyline = [];
      let pvx = 0, pvy = 0;
      for (let i = 0; i < max; i++) {
        const a = f(x, y);
        let vx = dir * Math.cos(a), vy = dir * Math.sin(a);
        if (vx * pvx + vy * pvy < 0) { vx = -vx; vy = -vy; } // keep heading on axial fields
        pvx = vx; pvy = vy;
        x += step * vx;
        y += step * vy;
        if (!geom.inBounds([x, y], o.bounds)) break;
        seg.push([x, y]);
      }
      if (dir === 1) pts.push(...seg);
      else pts.unshift(...seg.reverse());
    }
    return pts;
  },

  /** Evenly spaced streamlines filling the bounds (Jobard-Lefer style). */
  even(
    f: AngleField,
    b: Bounds,
    o: { separation?: number | ((x: number, y: number) => number); minSeparation?: number; step?: number; maxSteps?: number; minPoints?: number; seeds?: number; random?: () => number } = {},
  ): Polyline[] {
    const sepFn = typeof o.separation === "function" ? o.separation : null;
    const dsep = Math.max(0.3, sepFn ? o.minSeparation ?? 1 : (o.separation as number | undefined) ?? 3.4);
    const local = (x: number, y: number) => (sepFn ? Math.max(dsep, sepFn(x, y)) : dsep);
    const step = o.step ?? 1.1;
    const max = o.maxSteps ?? 400;
    const minPts = o.minPoints ?? 12;
    const rnd = o.random ?? mulberry32(1);
    const cell = dsep;
    const gw = Math.ceil(b.w / cell) + 2;
    const grid = new Map<number, number[]>(); // cell -> flat [x,y,id,...]
    const key = (x: number, y: number) => Math.floor((y - b.y) / cell) * gw + Math.floor((x - b.x) / cell);
    const free = (x: number, y: number, own: number) => {
      const cx = Math.floor((x - b.x) / cell);
      const cy = Math.floor((y - b.y) / cell);
      const ls = local(x, y);
      const lim = (ls * 0.92) ** 2;
      const rr = Math.ceil(ls / cell);
      for (let j = cy - rr; j <= cy + rr; j++)
        for (let i = cx - rr; i <= cx + rr; i++) {
          const arr = grid.get(j * gw + i);
          if (!arr) continue;
          for (let k = 0; k < arr.length; k += 3) {
            if (arr[k + 2] !== own && (arr[k] - x) ** 2 + (arr[k + 1] - y) ** 2 < lim) return false;
          }
        }
      return true;
    };
    const out: Polyline[] = [];
    const nSeeds = o.seeds ?? Math.ceil(((b.w * b.h) / (dsep * dsep)) * (sepFn ? 0.9 : 0.6));
    for (let id = 0; id < nSeeds; id++) {
      const sx = b.x + rnd() * b.w;
      const sy = b.y + rnd() * b.h;
      if (!free(sx, sy, -1)) continue;
      let pts: Polyline = [[sx, sy]];
      for (const dir of [1, -1]) {
        let x = sx;
        let y = sy;
        const seg: Polyline = [];
        let pvx = 0, pvy = 0;
        for (let i = 0; i < max; i++) {
          const a = f(x, y);
          let vx = dir * Math.cos(a), vy = dir * Math.sin(a);
          if (vx * pvx + vy * pvy < 0) { vx = -vx; vy = -vy; }
          pvx = vx; pvy = vy;
          x += step * vx;
          y += step * vy;
          if (!geom.inBounds([x, y], b) || !free(x, y, id)) break;
          seg.push([x, y]);
        }
        pts = dir === 1 ? pts.concat(seg) : seg.reverse().concat(pts);
      }
      if (pts.length < minPts) continue;
      for (const [x, y] of pts) {
        const k = key(x, y);
        let arr = grid.get(k);
        if (!arr) grid.set(k, (arr = []));
        arr.push(x, y, id);
      }
      out.push(geom.simplify(pts, 0.05));
    }
    return out;
  },
};

export const color = {
  /** Mix two hex colours. */
  mix(a: string, b: string, t: number): string {
    const pa = parseInt(a.slice(1), 16);
    const pb = parseInt(b.slice(1), 16);
    const ch = (p: number, s: number) => (p >> s) & 255;
    const m = (s: number) => Math.round(ch(pa, s) + (ch(pb, s) - ch(pa, s)) * t);
    return "#" + ((1 << 24) | (m(16) << 16) | (m(8) << 8) | m(0)).toString(16).slice(1);
  },
};

export const fonts = FONT_NAMES;

export const MODULE = { sketch, param, geom, list, field, trace, color, fonts };
