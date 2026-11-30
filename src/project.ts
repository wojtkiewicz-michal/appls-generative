import type { Project, SheetSpec } from "./model";
import { TEMPLATES } from "./templates";

export function newProject(name: string, sheet: SheetSpec, format: string, template: string): Project {
  return {
    id: crypto.randomUUID(),
    name,
    created: Date.now(),
    updated: Date.now(),
    code: TEMPLATES[template] ?? TEMPLATES.Blank,
    seed: Math.floor(Math.random() * 10000),
    params: {},
    sheet,
    styles: {},
    presets: [],
    format,
    exportVersion: 0,
  };
}
