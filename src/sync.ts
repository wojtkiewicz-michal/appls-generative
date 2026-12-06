// GitHub sync of projects to a private repo (default wojtkiewicz-michal/appls-projects).
// Each project is a readable folder: projects/<yyyy-mm>_<name>/project.json, sketch.ts, thumb.jpg, assets/, variations/
// sketch.ts is the source of truth for code, so Claude can edit sketches directly in the repo.
import type { Project } from "./model";
import { assetStore, slug, store } from "./store";
import { mimeFor } from "./assets";

export interface SyncConfig {
  token: string;
  repo: string; // owner/name
  branch: string;
}

const KEY = "appls.github";
export function getConfig(): SyncConfig | null {
  try {
    const c = JSON.parse(localStorage.getItem(KEY) || "null");
    return c?.token && c?.repo ? { branch: "main", ...c } : null;
  } catch {
    return null;
  }
}
export function setConfig(c: SyncConfig | null) {
  if (c) localStorage.setItem(KEY, JSON.stringify(c));
  else localStorage.removeItem(KEY);
}

async function api<T>(c: SyncConfig, path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`https://api.github.com/repos/${c.repo}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${c.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (!r.ok) {
    const msg = await r.text().catch(() => "");
    throw new Error(`GitHub ${r.status}: ${msg.slice(0, 160)}`);
  }
  return r.status === 204 ? (undefined as T) : r.json();
}

const enc = new TextEncoder();
const dec = new TextDecoder();
function b64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array {
  return Uint8Array.from(atob(s.replace(/\n/g, "")), (c) => c.charCodeAt(0));
}

export function hashCode(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(16);
}

export function folderFor(p: Project): string {
  return p.sync?.path ?? `${new Date(p.created).toISOString().slice(0, 7)}_${slug(p.name)}`;
}

function jsonOf(p: Project): string {
  const { code: _c, thumb: _t, sync: _s, ...rest } = p;
  // variation thumbnails are stored as files next to project.json
  if (rest.variations) rest.variations = rest.variations.map(({ thumb: _vt, ...v }) => v);
  return JSON.stringify(rest, null, 2) + "\n";
}

/** Git blob id computed locally, so unchanged files are not uploaded again. */
async function gitSha(bytes: Uint8Array): Promise<string> {
  const head = enc.encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", all));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const jpegBytes = (dataUrl?: string) => (dataUrl?.startsWith("data:image/jpeg;base64,") ? unb64(dataUrl.split(",")[1]) : null);

async function headTree(c: SyncConfig) {
  const ref = await api<{ object: { sha: string } }>(c, `/git/ref/heads/${c.branch}`);
  const commit = await api<{ tree: { sha: string } }>(c, `/git/commits/${ref.object.sha}`);
  return { commitSha: ref.object.sha, treeSha: commit.tree.sha };
}

async function blob(c: SyncConfig, content: Uint8Array): Promise<string> {
  const r = await api<{ sha: string }>(c, "/git/blobs", { method: "POST", body: JSON.stringify({ content: b64(content), encoding: "base64" }) });
  return r.sha;
}

/** Commit one project (json, code, thumbnail) in a single commit. */
export async function pushProject(c: SyncConfig, p: Project): Promise<void> {
  const folder = folderFor(p);
  const base = `projects/${folder}`;
  const jsonSha = await blob(c, enc.encode(jsonOf(p)));
  const codeSha = await blob(c, enc.encode(p.code));
  const tree: { path: string; mode: string; type: string; sha: string }[] = [
    { path: `${base}/project.json`, mode: "100644", type: "blob", sha: jsonSha },
    { path: `${base}/sketch.ts`, mode: "100644", type: "blob", sha: codeSha },
  ];
  const first = await headTree(c);
  const known = new Set((await api<{ tree: { sha: string }[] }>(c, `/git/trees/${first.treeSha}?recursive=1`)).tree.map((e) => e.sha));
  const file = async (path: string, bytes: Uint8Array) => {
    const sha = await gitSha(bytes);
    tree.push({ path, mode: "100644", type: "blob", sha: known.has(sha) ? sha : await blob(c, bytes) });
  };
  const tb = jpegBytes(p.thumb);
  if (tb) await file(`${base}/thumb.jpg`, tb);
  const vpaths = new Set<string>();
  for (const v of p.variations ?? []) {
    const vb = jpegBytes(v.thumb);
    if (!vb) continue;
    vpaths.add(`${base}/variations/${v.id}.jpg`);
    await file(`${base}/variations/${v.id}.jpg`, vb);
  }
  // assets: upload new or changed files, remove files deleted in the app
  const recs = await assetStore.list(p.id);
  const uploaded: { key: string; sha: string }[] = [];
  for (const r of recs) {
    const sha = r.sha ?? (await blob(c, new Uint8Array(await r.blob.arrayBuffer())));
    if (!r.sha) uploaded.push({ key: r.key, sha });
    tree.push({ path: `${base}/assets/${r.name}`, mode: "100644", type: "blob", sha });
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    const head = await headTree(c);
    const remote = await api<{ tree: { path: string; type: string; sha: string }[] }>(c, `/git/trees/${head.treeSha}?recursive=1`);
    // has this project changed on GitHub since this device last synced it? then don't overwrite it
    const prev = p.sync?.renameFrom ?? p.sync?.path;
    if (prev && p.sync?.jsonSha) {
      const at = (n: string) => remote.tree.find((e) => e.path === `projects/${prev}/${n}`)?.sha;
      const rj = at("project.json"), rc = at("sketch.ts");
      if ((rj && rj !== p.sync.jsonSha && rj !== jsonSha) || (rc && rc !== p.sync.codeSha && rc !== codeSha)) throw new SyncConflict(p.name);
    }
    const old = p.sync?.renameFrom && p.sync.renameFrom !== folder ? `projects/${p.sync.renameFrom}/` : null;
    const deletions = remote.tree
      .filter((e) => e.type === "blob" && (
        (old && e.path.startsWith(old)) ||
        (e.path.startsWith(`${base}/assets/`) && !recs.some((r) => `${base}/assets/${r.name}` === e.path)) ||
        (e.path.startsWith(`${base}/variations/`) && !vpaths.has(e.path))))
      .map((e) => ({ path: e.path, mode: "100644", type: "blob", sha: null }));
    const t = await api<{ sha: string }>(c, "/git/trees", { method: "POST", body: JSON.stringify({ base_tree: head.treeSha, tree: [...tree, ...deletions] }) });
    const message = old ? `Rename ${p.sync!.renameFrom} to ${folder}` : `Update ${p.name}`;
    const commit = await api<{ sha: string }>(c, "/git/commits", { method: "POST", body: JSON.stringify({ message, tree: t.sha, parents: [head.commitSha] }) });
    try {
      await api(c, `/git/refs/heads/${c.branch}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
      p.sync = { ...(p.sync ?? {}), path: folder, jsonSha, codeSha, codeHash: hashCode(p.code), dirty: false, lastSync: Date.now(), renameFrom: undefined, repo: c.repo };
      for (const u of uploaded) {
        const r = recs.find((x) => x.key === u.key);
        if (r) await assetStore.put({ ...r, sha: u.sha });
      }
      return;
    } catch (e) {
      if (attempt) throw e; // someone else committed meanwhile: retry once on the new head
    }
  }
}

/** The project changed on GitHub (another device) since this device last synced it. */
export class SyncConflict extends Error {
  constructor(name: string) { super(`${name} changed on another device`); this.name = "SyncConflict"; }
}

export interface PullResult {
  added: number;
  updated: number;
  conflicts: number;
  removed: number;
}

// Deleted projects: their folders are removed from GitHub; queued here while offline so a pull doesn't bring them back.
const TOMB = "appls.deleted";
const tombs = (): string[] => { try { return JSON.parse(localStorage.getItem(TOMB) || "[]"); } catch { return []; } };
const setTombs = (t: string[]) => localStorage.setItem(TOMB, JSON.stringify([...new Set(t)]));
export function queueDelete(folders: string[]) { setTombs([...tombs(), ...folders]); }

/** Remove queued project folders from GitHub (one commit). */
export async function flushDeletes(c: SyncConfig): Promise<number> {
  const queued = tombs();
  if (!queued.length) return 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const head = await headTree(c);
    const remote = await api<{ tree: { path: string; type: string }[] }>(c, `/git/trees/${head.treeSha}?recursive=1`);
    const del = remote.tree.filter((e) => e.type === "blob" && queued.some((f) => e.path.startsWith(`projects/${f}/`)));
    if (!del.length) { setTombs([]); return 0; }
    const t = await api<{ sha: string }>(c, "/git/trees", { method: "POST", body: JSON.stringify({ base_tree: head.treeSha, tree: del.map((e) => ({ path: e.path, mode: "100644", type: "blob", sha: null })) }) });
    const commit = await api<{ sha: string }>(c, "/git/commits", { method: "POST", body: JSON.stringify({ message: `Delete ${queued.join(", ")}`, tree: t.sha, parents: [head.commitSha] }) });
    try {
      await api(c, `/git/refs/heads/${c.branch}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
      setTombs(tombs().filter((f) => !queued.includes(f)));
      return queued.length;
    } catch (e) {
      if (attempt) throw e;
    }
  }
  return 0;
}

/** Bring remote changes in. Local unsynced edits are never overwritten: a conflict keeps both. */
export async function pullAll(c: SyncConfig): Promise<PullResult> {
  const res: PullResult = { added: 0, updated: 0, conflicts: 0, removed: 0 };
  const deleted = new Set(tombs());
  const head = await headTree(c);
  const tree = await api<{ tree: { path: string; sha: string; type: string }[]; truncated?: boolean }>(c, `/git/trees/${head.treeSha}?recursive=1`);
  const folders = new Map<string, { json?: string; code?: string; thumb?: string; assets?: { name: string; sha: string }[]; vthumbs?: Map<string, string> }>();
  for (const e of tree.tree) {
    const vm = e.type === "blob" && e.path.match(/^projects\/([^/]+)\/variations\/([^/]+)\.jpg$/);
    if (vm) {
      const f = folders.get(vm[1]) ?? {};
      (f.vthumbs ??= new Map()).set(vm[2], e.sha);
      folders.set(vm[1], f);
      continue;
    }
    const am = e.type === "blob" && e.path.match(/^projects\/([^/]+)\/assets\/([^/]+)$/);
    if (am) {
      const f = folders.get(am[1]) ?? {};
      (f.assets ??= []).push({ name: am[2], sha: e.sha });
      folders.set(am[1], f);
      continue;
    }
    const m = e.path.match(/^projects\/([^/]+)\/(project\.json|sketch\.ts|thumb\.jpg)$/);
    if (!m) continue;
    const f = folders.get(m[1]) ?? {};
    if (m[2] === "project.json") f.json = e.sha;
    else if (m[2] === "sketch.ts") f.code = e.sha;
    else f.thumb = e.sha;
    folders.set(m[1], f);
  }
  const local = await store.list();
  const text = async (sha: string) => dec.decode(unb64((await api<{ content: string }>(c, `/git/blobs/${sha}`)).content));
  for (const [folder, f] of folders) {
    if (!f.json || !f.code || deleted.has(folder)) continue;
    // folder this device renamed away from: skip unless the other device changed it meanwhile (then keep both)
    const renamedHere = local.find((p) => p.sync?.renameFrom === folder);
    if (renamedHere && renamedHere.sync?.jsonSha === f.json && renamedHere.sync?.codeSha === f.code) continue;
    let mine = renamedHere ?? local.find((p) => p.sync?.path === folder);
    if (mine && !mine.sync?.dirty) await syncAssets(c, mine.id, f.assets ?? []);
    if (mine && mine.sync?.jsonSha === f.json && mine.sync?.codeSha === f.code) {
      if (mine.sync.repo !== c.repo && !mine.sync.dirty) await store.put({ ...mine, sync: { ...mine.sync, repo: c.repo } });
      continue;
    }
    const remote = JSON.parse(await text(f.json)) as Project;
    remote.code = await text(f.code);
    const jpeg = async (sha: string) => "data:image/jpeg;base64," + (await api<{ content: string }>(c, `/git/blobs/${sha}`)).content.replace(/\n/g, "");
    if (f.thumb) remote.thumb = await jpeg(f.thumb);
    for (const v of remote.variations ?? []) {
      const sha = f.vthumbs?.get(v.id);
      if (sha) v.thumb = await jpeg(sha);
    }
    // renamed on another device: same project id, its old folder is gone
    let moved = false;
    if (!mine) {
      mine = local.find((p) => p.id === remote.id && !!p.sync?.path && p.sync.path !== folder && !folders.has(p.sync.path));
      moved = !!mine;
    }
    remote.sync = { path: folder, jsonSha: f.json, codeSha: f.code, codeHash: hashCode(remote.code), dirty: false, lastSync: Date.now(), repo: c.repo };
    if (!mine) {
      const byId = local.find((p) => p.id === remote.id);
      if (byId && !byId.sync?.path) remote.id = crypto.randomUUID();
      await store.put(remote);
      await syncAssets(c, remote.id, f.assets ?? []);
      res.added++;
    } else if (!mine.sync?.dirty) {
      await store.put({ ...remote, id: mine.id });
      if (moved) await syncAssets(c, mine.id, f.assets ?? []);
      res.updated++;
    } else {
      const copyId = crypto.randomUUID();
      await store.put({ ...remote, id: copyId, name: `${remote.name} (other version)`, sync: undefined });
      // the other version is now kept as a copy, so this device's version may replace it on GitHub
      await store.put({ ...mine, sync: { ...mine.sync!, jsonSha: f.json, codeSha: f.code } });
      await syncAssets(c, copyId, f.assets ?? []);
      res.conflicts++;
    }
  }
  // deleted on another device: its folder is gone. Remove it here too, unless it has unsynced edits (then it goes back up).
  if (!tree.truncated && folders.size) {
    for (const p of await store.list()) {
      const path = p.sync?.path;
      if (!path || p.sync?.repo !== c.repo || p.sync?.dirty || p.sync?.renameFrom || folders.has(path)) continue;
      await store.remove(p.id);
      for (const a of await assetStore.list(p.id)) await assetStore.remove(a.key);
      res.removed++;
    }
  }
  return res;
}

/** Make a project's local assets match the repo (download new or changed, remove deleted). */
async function syncAssets(c: SyncConfig, projectId: string, remote: { name: string; sha: string }[]) {
  const local = await assetStore.list(projectId);
  for (const a of remote) {
    const have = local.find((l) => l.name === a.name);
    if (have?.sha === a.sha) continue;
    const bytes = unb64((await api<{ content: string }>(c, `/git/blobs/${a.sha}`)).content);
    const mime = mimeFor(a.name);
    await assetStore.put({ key: `${projectId}/${a.name}`, projectId, name: a.name, mime, blob: new Blob([bytes as BlobPart], { type: mime }), size: bytes.length, updated: Date.now(), sha: a.sha });
  }
  for (const l of local) if (l.sha && !remote.some((a) => a.name === l.name)) await assetStore.remove(l.key);
}

export async function testConfig(c: SyncConfig): Promise<string> {
  await headTree(c);
  return "Connected";
}
