// Plot-time estimate for what is currently on screen.
import type { LayerData, Polyline } from "./model";
import type { Bbox } from "./render/draw";

export interface PlotSettings {
  drawSpeed: number; // mm/s pen down
  travelSpeed: number; // mm/s pen up
  liftTime: number; // s per pen lift + drop
  penChange: number; // s per pen change
}
// Conservative defaults for an iDraw H at A1 quality settings; adjustable later.
export const DEFAULT_PLOT: PlotSettings = { drawSpeed: 35, travelSpeed: 120, liftTime: 0.35, penChange: 60 };

export interface PlotEstimate {
  paths: number;
  down: number; // mm
  up: number; // mm
  seconds: number;
  perLayer: { name: string; seconds: number }[];
}

function clipLen(p: Polyline, c: Bbox): { len: number; start?: [number, number]; end?: [number, number] } {
  let len = 0;
  let start: [number, number] | undefined;
  let end: [number, number] | undefined;
  for (let i = 1; i < p.length; i++) {
    const [ax, ay] = p[i - 1];
    const [bx, by] = p[i];
    let t0 = 0, t1 = 1;
    const dx = bx - ax, dy = by - ay;
    let ok = true;
    for (const [pp, q] of [[-dx, ax - c.x0], [dx, c.x1 - ax], [-dy, ay - c.y0], [dy, c.y1 - ay]] as [number, number][]) {
      if (pp === 0) { if (q < 0) { ok = false; break; } }
      else {
        const r = q / pp;
        if (pp < 0) t0 = Math.max(t0, r);
        else t1 = Math.min(t1, r);
      }
    }
    if (!ok || t0 >= t1) continue;
    len += Math.hypot(dx, dy) * (t1 - t0);
    if (!start) start = [ax + dx * t0, ay + dy * t0];
    end = [ax + dx * t1, ay + dy * t1];
  }
  return { len, start, end };
}

/** Pen-up travel with a greedy nearest-neighbour order (paths may be drawn either way). */
function travel(segs: { a: [number, number]; b: [number, number] }[]): number {
  if (segs.length > 6000) {
    let t = 0, pos: [number, number] = [0, 0];
    for (const s of segs) { t += Math.hypot(s.a[0] - pos[0], s.a[1] - pos[1]); pos = s.b; }
    return t;
  }
  const used = new Uint8Array(segs.length);
  let pos: [number, number] = [0, 0];
  let t = 0;
  for (let k = 0; k < segs.length; k++) {
    let best = -1, bd = Infinity, rev = false;
    for (let i = 0; i < segs.length; i++) {
      if (used[i]) continue;
      const s = segs[i];
      const da = (s.a[0] - pos[0]) ** 2 + (s.a[1] - pos[1]) ** 2;
      const db = (s.b[0] - pos[0]) ** 2 + (s.b[1] - pos[1]) ** 2;
      if (da < bd) { bd = da; best = i; rev = false; }
      if (db < bd) { bd = db; best = i; rev = true; }
    }
    used[best] = 1;
    t += Math.sqrt(bd);
    pos = rev ? segs[best].a : segs[best].b;
  }
  return t;
}

export function estimatePlot(layers: LayerData[], visible: Bbox, s: PlotSettings = DEFAULT_PLOT): PlotEstimate {
  let paths = 0, down = 0, up = 0, seconds = 0;
  const perLayer: PlotEstimate["perLayer"] = [];
  let usedLayers = 0;
  for (const l of layers) {
    let ld = 0, lu = 0, lp = 0;
    const segs: { a: [number, number]; b: [number, number] }[] = [];
    for (const p of l.paths) {
      const r = clipLen(p, visible);
      if (!r.start || r.len <= 0) continue;
      lp++;
      ld += r.len;
      segs.push({ a: r.start, b: r.end! });
    }
    lu = travel(segs);
    if (lp === 0) continue;
    usedLayers++;
    const sec = ld / s.drawSpeed + lu / s.travelSpeed + lp * s.liftTime;
    perLayer.push({ name: l.name, seconds: sec });
    paths += lp; down += ld; up += lu; seconds += sec;
  }
  seconds += Math.max(0, usedLayers - 1) * s.penChange;
  return { paths, down, up, seconds, perLayer };
}

export function fmtDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h > 0 ? `${h} h ${String(m).padStart(2, "0")} min` : `${m} min`;
}
