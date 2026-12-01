// Plot optimisation: remove duplicates, join touching paths, order paths to cut pen-up travel.
import type { LayerData, Polyline } from "./model";

export interface OptStats {
  pathsBefore: number;
  pathsAfter: number;
  travelBefore: number; // mm
  travelAfter: number;
}

const d2 = (a: number[], b: number[]) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;

function travel(paths: Polyline[]) {
  let t = 0;
  let pos = [0, 0];
  for (const p of paths) {
    t += Math.sqrt(d2(pos, p[0]));
    pos = p[p.length - 1];
  }
  return t;
}

function dedupe(paths: Polyline[]): Polyline[] {
  const seen = new Set<string>();
  const r = (n: number) => Math.round(n * 20);
  return paths.filter((p) => {
    const a = p[0], b = p[p.length - 1];
    const k1 = `${r(a[0])},${r(a[1])},${r(b[0])},${r(b[1])},${p.length}`;
    const k2 = `${r(b[0])},${r(b[1])},${r(a[0])},${r(a[1])},${p.length}`;
    if (seen.has(k1) || seen.has(k2)) return false;
    seen.add(k1);
    return true;
  });
}

function merge(paths: Polyline[], tol: number): Polyline[] {
  const t2 = tol * tol;
  const out: Polyline[] = [];
  const used = new Uint8Array(paths.length);
  const cell = Math.max(tol * 4, 1);
  const grid = new Map<string, number[]>();
  const key = (p: number[]) => `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
  paths.forEach((p, i) => {
    for (const e of [p[0], p[p.length - 1]]) {
      const k = key(e);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push(i);
    }
  });
  const near = (pt: number[]) => {
    const cx = Math.floor(pt[0] / cell), cy = Math.floor(pt[1] / cell);
    const res: number[] = [];
    for (let i = cx - 1; i <= cx + 1; i++) for (let j = cy - 1; j <= cy + 1; j++) res.push(...(grid.get(`${i},${j}`) ?? []));
    return res;
  };
  for (let i = 0; i < paths.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    let cur = paths[i].slice();
    for (let grow = true; grow; ) {
      grow = false;
      const end = cur[cur.length - 1];
      for (const j of near(end)) {
        if (used[j]) continue;
        const q = paths[j];
        if (d2(end, q[0]) <= t2) { cur = cur.concat(q.slice(1)); used[j] = 1; grow = true; break; }
        if (d2(end, q[q.length - 1]) <= t2) { cur = cur.concat(q.slice(0, -1).reverse()); used[j] = 1; grow = true; break; }
      }
    }
    out.push(cur);
  }
  return out;
}

function sortPaths(paths: Polyline[]): Polyline[] {
  if (paths.length > 8000) return paths;
  const used = new Uint8Array(paths.length);
  const out: Polyline[] = [];
  let pos = [0, 0];
  for (let k = 0; k < paths.length; k++) {
    let bi = -1, bd = Infinity, rev = false;
    for (let i = 0; i < paths.length; i++) {
      if (used[i]) continue;
      const p = paths[i];
      const a = d2(pos, p[0]);
      const b = d2(pos, p[p.length - 1]);
      if (a < bd) { bd = a; bi = i; rev = false; }
      if (b < bd) { bd = b; bi = i; rev = true; }
    }
    used[bi] = 1;
    const p = rev ? paths[bi].slice().reverse() : paths[bi];
    out.push(p);
    pos = p[p.length - 1];
  }
  return out;
}

export function optimise(layers: LayerData[], o: { mergeTol?: number } = {}): { layers: LayerData[]; stats: OptStats } {
  const stats: OptStats = { pathsBefore: 0, pathsAfter: 0, travelBefore: 0, travelAfter: 0 };
  const out = layers.map((l) => {
    stats.pathsBefore += l.paths.length;
    stats.travelBefore += travel(l.paths);
    const paths = sortPaths(merge(dedupe(l.paths), o.mergeTol ?? 0.05));
    stats.pathsAfter += paths.length;
    stats.travelAfter += travel(paths);
    return { ...l, paths, keys: undefined, colors: undefined };
  });
  return { layers: out, stats };
}
