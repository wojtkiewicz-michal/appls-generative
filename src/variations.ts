// Variations: saved states inside one project, so variants of a sketch don't become separate projects.
import type { Project, Variation } from "./model";

const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

export function snapshot(p: Project, name: string, thumb?: string): Variation {
  const now = Date.now();
  return {
    id: crypto.randomUUID().slice(0, 8),
    name,
    created: now,
    updated: now,
    code: p.code,
    seed: p.seed,
    params: structuredClone(p.params),
    styles: structuredClone(p.styles),
    print: p.print ? structuredClone(p.print) : undefined,
    anim: p.anim ? structuredClone(p.anim) : undefined,
    thumb,
  };
}

/** Overwrite a variation with the current state, keeping its id and name. */
export function updateFrom(v: Variation, p: Project, thumb?: string): void {
  const s = snapshot(p, v.name, thumb ?? v.thumb);
  Object.assign(v, { ...s, id: v.id, created: v.created });
}

/** True when the project's current state differs from the variation. */
export function differs(p: Project, v: Variation): boolean {
  if (p.code !== v.code || p.seed !== v.seed) return true;
  if (stable(p.params) !== stable(v.params) || stable(p.styles) !== stable(v.styles)) return true;
  if (v.print && stable(p.print) !== stable(v.print)) return true;
  if (v.anim && stable(p.anim) !== stable(v.anim)) return true;
  return false;
}

export function apply(p: Project, v: Variation, withCode: boolean): void {
  if (withCode) p.code = v.code;
  p.seed = v.seed;
  p.params = structuredClone(v.params);
  p.styles = structuredClone(v.styles);
  if (v.print) p.print = structuredClone(v.print);
  if (v.anim) p.anim = structuredClone(v.anim);
  p.activeVariation = v.id;
}

export function nextName(p: Project): string {
  const used = new Set((p.variations ?? []).map((v) => v.name));
  let n = (p.variations?.length ?? 0) + 1;
  while (used.has(`Variation ${n}`)) n++;
  return `Variation ${n}`;
}

/** Turn old seed+parameter presets into variations (once). */
export function migratePresets(p: Project): boolean {
  if (!p.presets?.length || p.variations?.length) return false;
  p.variations = p.presets.map((q) => ({ ...snapshot(p, q.name), seed: q.seed, params: structuredClone(q.params) }));
  const act = p.variations.find((v) => v.name === p.activePreset);
  p.activeVariation = act?.id;
  delete p.presets;
  delete p.activePreset;
  return true;
}

export function renameProject(p: Project, name: string): void {
  const n = name.trim();
  if (!n || n === p.name) return;
  p.name = n;
  p.updated = Date.now();
  if (p.sync?.path) {
    p.sync = { ...p.sync, renameFrom: p.sync.renameFrom ?? p.sync.path, path: undefined, dirty: true };
  } else if (p.sync) p.sync.dirty = true;
}
