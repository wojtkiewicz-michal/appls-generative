// Bring projects made from an artwork template up to the template's latest code.
// Projects do not record their template, so it is recognised from the sketch's first comment line (the words before
// the first "·", e.g. "// Sunset · ..."). The old state is kept as a variation; parameter values, seed, pens and
// settings carry over (parameters are matched by name, renamed ones fall back to their new defaults).
import type { Project } from "./model";
import { ARTWORKS, TEMPLATES } from "./templates";
import { snapshot } from "./variations";

const norm = (s: string) => s.replace(/\r\n?/g, "\n").trimEnd();
const firstLine = (code: string) => (code.split("\n").find((l) => l.trim().startsWith("//")) ?? "").replace(/^\s*\/\/\s*/, "");
const key = (line: string) => line.split("·")[0].trim().toLowerCase();

/** Older first lines that no longer match the template's own. */
const LEGACY: [RegExp, string][] = [[/^sunset\s*·\s*soft waves/i, "Sunset soft waves"]];

/** The artwork template this code was made from, or null. */
export function templateOf(code: string): string | null {
  const line = firstLine(code);
  if (!line.includes("·")) return null;
  for (const [re, t] of LEGACY) if (re.test(line) && t in TEMPLATES) return t;
  const k = key(line);
  for (const t of ARTWORKS) if (t in TEMPLATES && key(firstLine(TEMPLATES[t])) === k) return t;
  return null;
}

/** Template name when the project's code is behind its template, else null. */
export function outdatedTemplate(p: Project): string | null {
  const t = templateOf(p.code);
  return t && norm(p.code) !== norm(TEMPLATES[t]) ? t : null;
}

const stamp = () => new Date().toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Replace the code with the latest template, keeping the old state as a variation. Returns false if up to date. */
export function updateFromTemplate(p: Project): boolean {
  const t = outdatedTemplate(p);
  if (!t) return false;
  const vars = (p.variations ??= []);
  if (!vars.some((v) => norm(v.code) === norm(p.code) && JSON.stringify(v.params) === JSON.stringify(p.params) && v.seed === p.seed)) {
    vars.push(snapshot(p, `Before template update · ${stamp()}`, p.thumb));
  }
  p.code = TEMPLATES[t];
  p.activeVariation = undefined;
  p.updated = Date.now();
  return true;
}
