// Animation timeline: in what order and when each stroke appears.
import type { AnimSettings, LayerData, Polyline, PrintSettings, SheetSpec } from "../model";
import { mulberry32 } from "../runtime/noise";
import { pathColours } from "../brushes/render";

export interface TStroke {
  path: Polyline;
  color: string;
  width: number;
  len: number;
  layer: number;
  index: number;
  start: number;
  end: number;
}

export interface Timeline {
  strokes: TStroke[];
  length: number; // drawing seconds
  hold: number;
  convergence: number[];
  seeds: [number, number][];
}

function plen(p: Polyline) {
  let L = 0;
  for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return L;
}
const mid = (p: Polyline) => p[Math.floor(p.length / 2)];

export const ORDERS: { id: AnimSettings["order"]; name: string; sub: string }[] = [
  { id: "code", name: "Code order", sub: "as generated" },
  { id: "plot", name: "Plot order", sub: "pen path" },
  { id: "sweep", name: "Sweep", sub: "any angle" },
  { id: "radial-out", name: "Radial", sub: "out or in" },
  { id: "growth", name: "Growth", sub: "from one point" },
  { id: "multiseed", name: "Multi-seed", sub: "random points" },
  { id: "length", name: "By length", sub: "short to long" },
  { id: "pen", name: "By pen", sub: "layer by layer" },
  { id: "shuffled", name: "Shuffled", sub: "seeded" },
  { id: "custom", name: "Custom key", sub: "from code" },
];

export const REVEALS: { id: AnimSettings["reveal"]; name: string }[] = [
  { id: "appear", name: "Appear" },
  { id: "fade", name: "Fade in" },
  { id: "draw", name: "Draw on" },
  { id: "middle", name: "From middle" },
  { id: "wipe", name: "Wipe" },
  { id: "build", name: "Ink build-up" },
];

export function buildTimeline(layers: LayerData[], sheet: SheetSpec, a: AnimSettings, print?: PrintSettings): Timeline {
  const all: TStroke[] = [];
  layers.forEach((l, li) => {
    const cols = pathColours(l, print?.colour[l.name]);
    l.paths.forEach((p, i) => all.push({ path: p, color: cols[i], width: l.width, len: plen(p), layer: li, index: i, start: 0, end: 0 }));
  });
  const rnd = mulberry32(a.orderSeed ^ 0x51ed);
  const seeds: [number, number][] = [];
  let key: (s: TStroke, k: number) => number = (_s, k) => k;
  const dist = (s: TStroke, x: number, y: number) => Math.hypot(mid(s.path)[0] - x, mid(s.path)[1] - y);
  switch (a.order) {
    case "sweep": {
      const r = (a.angle * Math.PI) / 180;
      key = (s) => mid(s.path)[0] * Math.cos(r) + mid(s.path)[1] * Math.sin(r);
      break;
    }
    case "radial-out":
    case "radial-in":
      key = (s) => dist(s, sheet.w / 2, sheet.h / 2) * (a.order === "radial-in" ? -1 : 1);
      break;
    case "growth":
      seeds.push([sheet.w * (0.2 + 0.6 * rnd()), sheet.h * (0.2 + 0.6 * rnd())]);
      key = (s) => dist(s, seeds[0][0], seeds[0][1]);
      break;
    case "multiseed": {
      for (let i = 0; i < Math.max(1, a.seedPoints); i++) seeds.push([sheet.w * (0.1 + 0.8 * rnd()), sheet.h * (0.1 + 0.8 * rnd())]);
      key = (s) => Math.min(...seeds.map(([x, y]) => dist(s, x, y)));
      break;
    }
    case "length":
      key = (s) => s.len;
      break;
    case "pen":
      key = (s) => s.layer * 1e7 + s.index;
      break;
    case "shuffled": {
      const r = all.map(() => rnd());
      key = (_s, k) => r[k];
      break;
    }
    case "custom":
      key = (s, k) => layers[s.layer].keys?.[s.index] ?? k;
      break;
    case "plot": {
      // greedy nearest neighbour within each pen, pens in order
      const ordered: TStroke[] = [];
      for (let li = 0; li < layers.length; li++) {
        const rest = all.filter((s) => s.layer === li);
        let pos: [number, number] = [0, 0];
        while (rest.length) {
          let bi = 0, bd = Infinity;
          for (let i = 0; i < rest.length; i++) {
            const p = rest[i].path;
            const d = Math.min(Math.hypot(p[0][0] - pos[0], p[0][1] - pos[1]), Math.hypot(p[p.length - 1][0] - pos[0], p[p.length - 1][1] - pos[1]));
            if (d < bd) { bd = d; bi = i; }
          }
          const s = rest.splice(bi, 1)[0];
          pos = s.path[s.path.length - 1];
          ordered.push(s);
        }
      }
      all.splice(0, all.length, ...ordered);
      break;
    }
  }
  if (a.order !== "plot") {
    const keys = new Map(all.map((s, k) => [s, key(s, k)]));
    all.sort((x, y) => (keys.get(x)! - keys.get(y)!) * (a.reverse ? -1 : 1));
  } else if (a.reverse) all.reverse();

  // timing: each stroke takes time in proportion to its length; neighbours overlap
  const span = Math.max(1, a.length);
  const ov = Math.min(0.95, Math.max(0, a.overlap));
  let t = 0;
  for (const s of all) {
    const d = Math.max(0.02, s.len);
    s.start = t;
    s.end = t + d;
    t += d * (1 - ov);
  }
  const maxEnd = Math.max(1e-6, ...all.map((s) => s.end));
  for (const s of all) {
    s.start = (s.start / maxEnd) * span;
    s.end = a.reveal === "appear" ? s.start + 0.001 : (s.end / maxEnd) * span;
  }
  return { strokes: all, length: span, hold: a.hold, convergence: convergence(all, layers.length, span), seeds };
}

/** Moments where sound and image meet: a pen completes, the densest moment, the last stroke. */
function convergence(strokes: TStroke[], layerCount: number, L: number): number[] {
  const c: number[] = [];
  if (layerCount > 1) {
    const ends = new Map<number, number>();
    for (const s of strokes) ends.set(s.layer, Math.max(ends.get(s.layer) ?? 0, s.end));
    for (const e of ends.values()) if (e > L * 0.15 && e < L * 0.85) c.push(e);
  }
  const bins = 60;
  const h = new Array(bins).fill(0);
  for (const s of strokes) {
    const b0 = Math.floor((s.start / L) * bins), b1 = Math.min(bins - 1, Math.floor((s.end / L) * bins));
    for (let b = b0; b <= b1; b++) h[b]++;
  }
  let best = 0;
  for (let b = 1; b < bins; b++) if (h[b] > h[best]) best = b;
  const peak = ((best + 0.5) / bins) * L;
  if (peak > L * 0.15 && peak < L * 0.85) c.push(peak);
  const out: number[] = [];
  for (const t of c.sort((a, b) => a - b)) if (out.every((u) => Math.abs(u - t) > 3) && L - t > 3) out.push(t);
  // aim for about one meeting point every 10 s (2-4 per 30 s including the end), snapped to a stroke start
  const want = Math.max(1, Math.min(3, Math.round(L / 10)));
  for (const f of [0.3, 0.62, 0.46]) {
    if (out.length >= want) break;
    const target = L * f;
    let best = target, bd = Infinity;
    for (const s of strokes) { const d = Math.abs(s.start - target); if (d < bd) { bd = d; best = s.start; } }
    if (out.every((u) => Math.abs(u - best) > 3) && L - best > 3) out.push(best);
  }
  out.sort((a, b) => a - b);
  out.push(L);
  return out.slice(-4);
}
