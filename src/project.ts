import type { Project, SheetSpec } from "./model";
import { TEMPLATES } from "./templates";
import { slug } from "./store";

/** yymmdd, e.g. 261206 */
export function yymmdd(t: number): string {
  const d = new Date(t);
  return `${String(d.getFullYear() % 100).padStart(2, "0")}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}
export const tagOf = (p: Project) => p.tag ?? yymmdd(p.created);
/** Name as shown everywhere: "261206 Komorebi". */
export const fullName = (p: Project) => `${tagOf(p)} ${p.name}`;
/** Folder name on GitHub and on disk: 261206_komorebi (a -2 suffix is added by sync if taken). */
export const folderBase = (p: Project) => `${tagOf(p)}_${slug(p.name)}`;
export const projectFolder = (p: Project) => p.sync?.path ?? folderBase(p);

/** Give older projects their date tag; a name typed as "261206 Name" keeps that date. Returns true if changed. */
export function ensureTag(p: Project): boolean {
  if (p.tag) return false;
  const m = p.name.match(/^(\d{6})[\s_-]+(.+)$/);
  if (m) { p.tag = m[1]; p.name = m[2]; }
  else p.tag = yymmdd(p.created);
  return true;
}

/** Strip a date the user typed in front of a name (the date is added automatically). */
export const cleanName = (s: string) => s.trim().replace(/^\d{6}[\s_-]+/, "").trim();

export function newProject(name: string, sheet: SheetSpec, format: string, template: string): Project {
  const now = Date.now();
  return {
    id: crypto.randomUUID(),
    name: cleanName(name) || "Untitled",
    tag: yymmdd(now),
    created: now,
    updated: now,
    code: TEMPLATES[template] ?? TEMPLATES.Blank,
    seed: Math.floor(Math.random() * 10000),
    params: {},
    sheet,
    styles: {},
    format,
    exportVersion: 0,
  };
}
