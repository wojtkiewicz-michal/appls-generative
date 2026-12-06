// "Save all to disk": every project as a readable folder, the same layout as in the app and on GitHub.
//   projects/261206_komorebi/sketch.ts            main code
//                            project.json          sheet, seed, parameters, pens, print and animation settings
//                            thumb.jpg
//                            variations/<name>.ts  each variation's code, with <name>.json (its settings) and <name>.jpg
//                            assets/<file>
//                            exports/...           (written by Export, left untouched here)
// PC: into the exports folder (chosen once). iPad: one ZIP through the share sheet.
import type { Project } from "../model";
import { assetStore, slug, store } from "../store";
import { mainJson, varJson } from "../sync";
import { fullName, projectFolder, yymmdd } from "../project";
import { canUseFolder, chooseFolder, deliver, ensureFolderPermission, loadFolder, rootDir } from "./save";
import { zip } from "./zip";

const enc = new TextEncoder();
const jpeg = (u?: string) => (u?.startsWith("data:image/jpeg;base64,") ? Uint8Array.from(atob(u.split(",")[1]), (c) => c.charCodeAt(0)) : null);

/** Files of one project, paths relative to its folder. */
async function filesOf(p: Project): Promise<{ path: string; data: Uint8Array }[]> {
  const out: { path: string; data: Uint8Array }[] = [];
  out.push({ path: "sketch.ts", data: enc.encode(p.code) });
  out.push({ path: "project.json", data: enc.encode(mainJson(p)) });
  const t = jpeg(p.thumb);
  if (t) out.push({ path: "thumb.jpg", data: t });
  const used = new Set<string>();
  for (const v of p.variations ?? []) {
    let n = slug(v.name);
    for (let k = 2; used.has(n); k++) n = `${slug(v.name)}-${k}`;
    used.add(n);
    out.push({ path: `variations/${n}.ts`, data: enc.encode(v.code) });
    out.push({ path: `variations/${n}.json`, data: enc.encode(varJson(v)) });
    const vj = jpeg(v.thumb);
    if (vj) out.push({ path: `variations/${n}.jpg`, data: vj });
  }
  for (const a of await assetStore.list(p.id)) out.push({ path: `assets/${a.name}`, data: new Uint8Array(await a.blob.arrayBuffer()) });
  return out;
}

export async function saveAllToDisk(): Promise<string> {
  const projects = (await store.list()).sort((a, b) => fullName(a).localeCompare(fullName(b)));
  if (canUseFolder()) {
    if ((await loadFolder()) === null) await chooseFolder();
    if (!rootDir()) return "No folder chosen";
    const name = rootDir()!.name || "the chosen folder";
    if (!(await ensureFolderPermission())) return "No permission to write to the folder";
    const root = rootDir()!;
    const projDir = await root.getDirectoryHandle("projects", { create: true });
    let files = 0;
    for (const p of projects) {
      const dir = await projDir.getDirectoryHandle(projectFolder(p), { create: true });
      // variations are rewritten in full, so renamed or deleted ones don't linger
      try { await dir.removeEntry("variations", { recursive: true }); } catch { /* none yet */ }
      for (const f of await filesOf(p)) {
        const parts = f.path.split("/");
        let d = dir;
        for (const part of parts.slice(0, -1)) d = await d.getDirectoryHandle(part, { create: true });
        const fh = await d.getFileHandle(parts[parts.length - 1], { create: true });
        const w = await (fh as FileSystemFileHandle & { createWritable(): Promise<FileSystemWritableFileStream> }).createWritable();
        await w.write(f.data as BlobPart as Uint8Array<ArrayBuffer>);
        await w.close();
        files++;
      }
    }
    return `Saved ${projects.length} project${projects.length === 1 ? "" : "s"} (${files} files) to ${name}/projects`;
  }
  // iPad and other browsers without folder access: one ZIP
  const all: { path: string; data: Uint8Array }[] = [];
  for (const p of projects) for (const f of await filesOf(p)) all.push({ path: `projects/${projectFolder(p)}/${f.path}`, data: f.data });
  const blob = zip(all);
  const fname = `APPLS projects ${yymmdd(Date.now())}.zip`;
  await deliver({ name: fname, blob, bytes: blob.size });
  return `${projects.length} project${projects.length === 1 ? "" : "s"} in ${fname}`;
}
