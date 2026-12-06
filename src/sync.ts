// GitHub sync of projects to a private repo (e.g. wojtkiewicz-michal/appls-projects). Runs only when asked.
//
// Repo layout, one readable folder per project:
//   projects/<yymmdd>_<name>/project.json        main state: name, date, sheet, seed, parameters, pens, print, animation
//                            sketch.ts           main code (Claude can edit it directly)
//                            thumb.jpg
//                            variations/<id>.json, <id>.jpg   one file per variation
//                            assets/<file>
//
// Merging: every file is compared three ways, this device / GitHub / the last sync, so each side's changes are kept.
// Variations merge one by one. If both devices changed the same thing, this device's version stays and the other
// is kept next to it: a variation "(iPad)", or for the main state a variation "From iPad · 6 Dec".
// Nothing changes on this device until GitHub has accepted the commit, so a failed sync leaves no half-merged state.
import type { AssetRec, Project, SyncState, Variation } from "./model";
import { assetStore, store } from "./store";
import { mimeFor } from "./assets";
import { folderBase, ensureTag, fullName } from "./project";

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

class RefMoved extends Error {}

async function api<T>(c: SyncConfig, path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`https://api.github.com/repos/${c.repo}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${c.token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", ...(init.body ? { "Content-Type": "application/json" } : {}) },
  });
  if (!r.ok) {
    const msg = await r.text().catch(() => "");
    if (r.status === 422 && path.startsWith("/git/refs/")) throw new RefMoved();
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
  return Uint8Array.from(atob(s.replace(/\n/g, "")), (ch) => ch.charCodeAt(0));
}
const jpegBytes = (dataUrl?: string) => (dataUrl?.startsWith("data:image/jpeg;base64,") ? unb64(dataUrl.split(",")[1]) : null);
const jpegUrl = (b64s: string) => "data:image/jpeg;base64," + b64s.replace(/\n/g, "");

/** Git blob id, computed locally. */
export async function gitSha(bytes: Uint8Array): Promise<string> {
  const head = enc.encode(`blob ${bytes.length}\0`);
  const all = new Uint8Array(head.length + bytes.length);
  all.set(head);
  all.set(bytes, head.length);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-1", all));
  return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
}
const shaOf = (s: string) => gitSha(enc.encode(s));
const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));

// ---------------------------------------------------------------- file contents
// Only what describes the artwork goes into project.json; view state (open track, active variation, export counter)
// stays on each device so it never causes a clash.
const MAIN_KEYS = ["id", "name", "tag", "created", "format", "sheet", "seed", "params", "styles", "assetRes", "print", "anim"] as const;
export function mainJson(p: Project): string {
  const o: Record<string, unknown> = {};
  for (const k of MAIN_KEYS) if (p[k] !== undefined) o[k] = p[k];
  return JSON.stringify(o, null, 2) + "\n";
}
const VAR_KEYS = ["id", "name", "created", "updated", "code", "seed", "params", "styles", "print", "anim"] as const;
export function varJson(v: Variation): string {
  const o: Record<string, unknown> = {};
  for (const k of VAR_KEYS) if (v[k] !== undefined) o[k] = v[k];
  return JSON.stringify(o, null, 2) + "\n";
}

/** The device on the other side, for naming kept copies. */
function otherDevice(): string {
  const iPad = /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  return iPad ? "PC" : "iPad";
}
const shortDate = (t: number) => new Date(t).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

// ---------------------------------------------------------------- deleted projects
// Folders of deleted projects, removed from GitHub on the next sync.
const TOMB = "appls.deleted";
const tombs = (): string[] => { try { return JSON.parse(localStorage.getItem(TOMB) || "[]"); } catch { return []; } };
const setTombs = (t: string[]) => localStorage.setItem(TOMB, JSON.stringify([...new Set(t)]));
export function queueDelete(folders: string[]) { if (getConfig()) setTombs([...tombs(), ...folders]); }

// ---------------------------------------------------------------- what changed locally
interface LocalShas { main: string; code: string; vars: Record<string, string> }
async function localShas(p: Project): Promise<LocalShas> {
  const vars: Record<string, string> = {};
  for (const v of p.variations ?? []) vars[v.id] = await shaOf(varJson(v));
  return { main: await shaOf(mainJson(p)), code: await shaOf(p.code), vars };
}
const sameMap = (a: Record<string, string> = {}, b: Record<string, string> = {}) => {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => a[k] === b[k]);
};
async function hasLocalChanges(c: SyncConfig, p: Project, assets: AssetRec[]): Promise<boolean> {
  const b = p.sync;
  if (!b?.path || b.repo !== c.repo || !b.main) return true;
  const l = await localShas(p);
  if (l.main !== b.main || l.code !== b.code || !sameMap(l.vars, b.vars)) return true;
  const la: Record<string, string> = {};
  for (const a of assets) la[a.name] = a.sha ?? "new";
  return !sameMap(la, b.assets);
}

/** Number of projects with changes not yet on GitHub (plus deletions waiting). */
export async function pendingCount(): Promise<number> {
  const c = getConfig();
  if (!c) return 0;
  let n = tombs().length;
  for (const p of await store.list()) if (await hasLocalChanges(c, p, await assetStore.list(p.id))) n++;
  return n;
}

// ---------------------------------------------------------------- sync
export interface SyncReport {
  sent: number; // projects uploaded
  received: number; // projects changed here by the other device
  added: number; // new projects from GitHub
  removed: number; // deleted on the other device
  deletedRemote: number; // deleted here, now removed from GitHub
  kept: string[]; // copies kept after both devices changed the same thing
  newVariations: Record<string, number>; // project name -> variations that arrived
  changedIds: string[]; // local projects whose content changed (reload if open)
}

interface RemoteFolder {
  json?: string; code?: string; thumb?: string;
  vars: Map<string, { json?: string; jpg?: string }>;
  assets: Map<string, string>;
  all: string[]; // every file path in the folder
  id?: string;
  parsed?: Record<string, unknown>;
}

type Entry = { path: string; mode: "100644"; type: "blob"; sha: string | null };

/** A new repo created without a README has no branch yet: give it a first commit so sync can start. */
async function ensureBranch(c: SyncConfig): Promise<void> {
  try {
    await api(c, `/git/ref/heads/${c.branch}`);
  } catch (e) {
    const m = (e as Error).message;
    if (!/GitHub (404|409)/.test(m)) throw e;
    // 409: repo is empty. 404: branch missing (or repo not found: the PUT below then fails with a clear message)
    const readme = "# APPLS projects\n\nProjects synced by the APPLS app: one folder per project in projects/.\n";
    await api(c, "/contents/README.md", { method: "PUT", body: JSON.stringify({ message: "Start APPLS projects", content: b64(enc.encode(readme)), branch: c.branch }) });
  }
}

export async function syncAll(c: SyncConfig): Promise<SyncReport> {
  await ensureBranch(c);
  for (let attempt = 0; ; attempt++) {
    try {
      return await syncOnce(c);
    } catch (e) {
      // the other device committed in the same moment: start again from its commit
      if (e instanceof RefMoved && attempt < 2) continue;
      throw e;
    }
  }
}

async function syncOnce(c: SyncConfig): Promise<SyncReport> {
  const rep: SyncReport = { sent: 0, received: 0, added: 0, removed: 0, deletedRemote: 0, kept: [], newVariations: {}, changedIds: [] };
  const ref = await api<{ object: { sha: string } }>(c, `/git/ref/heads/${c.branch}`);
  const headCommit = ref.object.sha;
  const commitObj = await api<{ tree: { sha: string } }>(c, `/git/commits/${headCommit}`);
  const tree = await api<{ tree: { path: string; sha: string; type: string }[]; truncated?: boolean }>(c, `/git/trees/${commitObj.tree.sha}?recursive=1`);
  if (tree.truncated) throw new Error("The projects repo is too large to read in one go.");
  const known = new Set(tree.tree.map((e) => e.sha));
  const blobText = async (sha: string) => dec.decode(unb64((await api<{ content: string }>(c, `/git/blobs/${sha}`)).content));
  const blobB64 = async (sha: string) => (await api<{ content: string }>(c, `/git/blobs/${sha}`)).content;
  const upload = async (bytes: Uint8Array) => {
    const sha = await gitSha(bytes);
    if (!known.has(sha)) {
      await api(c, "/git/blobs", { method: "POST", body: JSON.stringify({ content: b64(bytes), encoding: "base64" }) });
      known.add(sha);
    }
    return sha;
  };

  // ---- index GitHub
  const queued = new Set(tombs());
  const folders = new Map<string, RemoteFolder>();
  for (const e of tree.tree) {
    if (e.type !== "blob") continue;
    const m = e.path.match(/^projects\/([^/]+)\/(.+)$/);
    if (!m) continue;
    const [, folder, rest] = m;
    const f: RemoteFolder = folders.get(folder) ?? { vars: new Map(), assets: new Map(), all: [] };
    folders.set(folder, f);
    f.all.push(e.path);
    if (rest === "project.json") f.json = e.sha;
    else if (rest === "sketch.ts") f.code = e.sha;
    else if (rest === "thumb.jpg") f.thumb = e.sha;
    else if (rest.startsWith("assets/")) f.assets.set(rest.slice(7), e.sha);
    else {
      const v = rest.match(/^variations\/([^/]+)\.(json|jpg)$/);
      if (v) {
        const r = f.vars.get(v[1]) ?? {};
        r[v[2] as "json" | "jpg"] = e.sha;
        f.vars.set(v[1], r);
      }
    }
  }
  const entries: Entry[] = [];
  const del = (path: string) => entries.push({ path, mode: "100644", type: "blob", sha: null });
  const put = (path: string, sha: string) => entries.push({ path, mode: "100644", type: "blob", sha });

  // deletions made on this device
  for (const folder of queued) {
    const f = folders.get(folder);
    if (f) { f.all.forEach(del); rep.deletedRemote++; }
    folders.delete(folder);
  }

  // which project lives in which folder
  const local = await store.list();
  for (const p of local) ensureTag(p);
  const byId = new Map<string, string>(); // id -> folder
  for (const [folder, f] of folders) {
    if (!f.json || !f.code) continue;
    const mine = local.find((p) => p.sync?.repo === c.repo && p.sync?.path === folder && p.sync?.main === f.json);
    if (mine) f.id = mine.id;
    else {
      f.parsed = JSON.parse(await blobText(f.json));
      f.id = String(f.parsed!.id ?? "");
    }
    if (f.id && !byId.has(f.id)) byId.set(f.id, folder);
  }

  // folder names: taken by other projects on GitHub or earlier in this sync
  const claimed = new Map<string, string>(); // folder -> id
  for (const [folder, f] of folders) if (f.id) claimed.set(folder, f.id);
  const folderFor = (p: Project, current?: string) => {
    const base = folderBase(p);
    if (current && current.replace(/-\d+$/, "") === base) return current;
    for (let n = 1; ; n++) {
      const name = n === 1 ? base : `${base}-${n}`;
      const owner = claimed.get(name);
      if (!owner || owner === p.id) { claimed.set(name, p.id); return name; }
    }
  };

  // ---- work out each project
  type Plan = { project: Project | null; drop?: boolean; assetsDown: { name: string; sha: string; bytes: Uint8Array }[]; assetsGone: string[]; assetsUp: { key: string; sha: string }[] };
  const plans: Plan[] = [];
  const other = otherDevice();

  const readRemote = async (f: RemoteFolder) => {
    const json = f.parsed ?? JSON.parse(await blobText(f.json!));
    const code = await blobText(f.code!);
    return { json, code };
  };
  const readVar = async (r: { json?: string; jpg?: string }): Promise<Variation> => {
    const v = JSON.parse(await blobText(r.json!)) as Variation;
    if (r.jpg) v.thumb = jpegUrl(await blobB64(r.jpg));
    return v;
  };

  /** Write a project's full file set under `folder`, removing anything stale in `old` folders. */
  const writeProject = async (p: Project, folder: string, assets: AssetRec[], olds: string[]) => {
    const base = `projects/${folder}`;
    const paths = new Set<string>();
    const w = (path: string, sha: string) => { paths.add(path); put(path, sha); };
    const st: SyncState = { repo: c.repo, path: folder, vars: {}, assets: {}, lastSync: Date.now() };
    st.main = await upload(enc.encode(mainJson(p)));
    w(`${base}/project.json`, st.main);
    st.code = await upload(enc.encode(p.code));
    w(`${base}/sketch.ts`, st.code);
    const tb = jpegBytes(p.thumb);
    if (tb) w(`${base}/thumb.jpg`, await upload(tb));
    for (const v of p.variations ?? []) {
      const s = await upload(enc.encode(varJson(v)));
      st.vars![v.id] = s;
      w(`${base}/variations/${v.id}.json`, s);
      const vb = jpegBytes(v.thumb);
      if (vb) w(`${base}/variations/${v.id}.jpg`, await upload(vb));
    }
    const up: { key: string; sha: string }[] = [];
    for (const a of assets) {
      const s = a.sha ?? (await upload(new Uint8Array(await a.blob.arrayBuffer())));
      if (!a.sha) up.push({ key: a.key, sha: s });
      st.assets![a.name] = s;
      w(`${base}/assets/${a.name}`, s);
    }
    for (const o of olds) for (const path of folders.get(o)?.all ?? []) if (!paths.has(path)) del(path);
    p.sync = st;
    return up;
  };

  // projects on this device
  for (const p of local) {
    const assets = await assetStore.list(p.id);
    const b: SyncState = p.sync?.repo === c.repo ? p.sync : {};
    const rFolder = byId.get(p.id);
    const r = rFolder ? folders.get(rFolder) : undefined;

    if (!r) {
      if (b.path && b.main && !(await hasLocalChanges(c, p, assets))) {
        // deleted on the other device, untouched here
        plans.push({ project: p, drop: true, assetsDown: [], assetsGone: [], assetsUp: [] });
        rep.removed++;
        continue;
      }
      // new here (or deleted elsewhere but changed here): upload
      const folder = folderFor(p);
      const up = await writeProject(p, folder, assets, []);
      plans.push({ project: p, assetsDown: [], assetsGone: [], assetsUp: up });
      rep.sent++;
      continue;
    }

    const l = await localShas(p);
    const final: Project = { ...p, variations: [...(p.variations ?? [])] };
    let push = false, pulled = false;
    let theirMain: { json: Record<string, unknown> & Partial<Project>; code: string } | null = null;
    const varsArrived: string[] = [];
    const arrivedIds = new Set<string>();

    // main state (project.json + sketch.ts)
    const lMain = l.main + l.code, rMain = r.json! + r.code!, bMain = (b.main ?? "") + (b.code ?? "");
    if (lMain !== rMain) {
      if (rMain === bMain) push = true; // only this device changed it
      else {
        const rr = await readRemote(r);
        if (lMain === bMain) {
          // only the other device changed it: take theirs
          for (const k of MAIN_KEYS) if (k !== "id") (final as unknown as Record<string, unknown>)[k] = rr.json[k];
          final.code = rr.code;
          if (r.thumb) final.thumb = jpegUrl(await blobB64(r.thumb));
          pulled = true;
        } else {
          // both changed: keep this device's; theirs becomes a variation (after the variation merge, see below)
          theirMain = rr;
          push = true;
        }
      }
    }

    // variations, one by one
    const ids = new Set([...Object.keys(l.vars), ...[...r.vars.keys()].filter((k) => r.vars.get(k)!.json), ...Object.keys(b.vars ?? {})]);
    for (const id of ids) {
      const lv = l.vars[id], rv = r.vars.get(id)?.json, bv = b.vars?.[id];
      if (lv === rv) continue;
      const idx = final.variations!.findIndex((v) => v.id === id);
      if (lv === bv) {
        // only the other device changed it
        if (!rv) final.variations!.splice(idx, 1);
        else {
          const v = await readVar(r.vars.get(id)!);
          if (idx >= 0) final.variations![idx] = v;
          else { final.variations!.push(v); varsArrived.push(v.name); arrivedIds.add(v.id); }
        }
        pulled = true;
      } else if (rv === bv) {
        push = true; // only this device changed it (added, edited or deleted)
      } else if (!lv) {
        // deleted here, changed there: keep theirs
        const v = await readVar(r.vars.get(id)!);
        final.variations!.push(v);
        varsArrived.push(v.name);
        arrivedIds.add(v.id);
        pulled = true;
      } else if (!rv) {
        push = true; // deleted there, changed here: keep ours
      } else {
        // both changed: keep ours, add theirs as a copy
        const v = await readVar(r.vars.get(id)!);
        const copy = { ...v, id: crypto.randomUUID().slice(0, 8), name: `${v.name} (${other})` };
        final.variations!.push(copy);
        rep.kept.push(`${fullName(p)}: ${copy.name}`);
        push = pulled = true;
      }
    }
    // a variation that arrived with the same name as one made here (both devices made "Variation 3"): tell them apart
    for (const v of final.variations!) {
      if (!arrivedIds.has(v.id)) continue;
      if (final.variations!.some((o) => o.id !== v.id && o.name === v.name)) {
        v.name = `${v.name} (${other})`;
        push = true;
      }
    }
    if (theirMain) {
      // keep the other device's working state, unless it is already one of the variations (e.g. it was just saved as one)
      const rm = theirMain;
      const look = (x: { code: string; seed?: number; params?: unknown; styles?: unknown }) => stable([x.code, x.seed, x.params ?? {}, x.styles ?? {}]);
      const theirs = look({ code: rm.code, seed: rm.json.seed, params: rm.json.params, styles: rm.json.styles });
      if (look(final) !== theirs && !final.variations!.some((v) => look(v) === theirs)) {
        const t = Date.now();
        const v: Variation = {
          id: crypto.randomUUID().slice(0, 8), name: `From ${other} · ${shortDate(t)}`, created: t, updated: t,
          code: rm.code, seed: rm.json.seed ?? 0, params: rm.json.params ?? {}, styles: rm.json.styles ?? {}, print: rm.json.print, anim: rm.json.anim,
          thumb: r.thumb ? jpegUrl(await blobB64(r.thumb)) : undefined,
        };
        final.variations!.push(v);
        rep.kept.push(`${fullName(p)}: ${v.name}`);
        pulled = true;
      }
    }
    final.variations!.sort((a, b2) => a.created - b2.created);

    // assets
    const down: Plan["assetsDown"] = [];
    const gone: string[] = [];
    const keep: AssetRec[] = [];
    const names = new Set([...assets.map((a) => a.name), ...r.assets.keys(), ...Object.keys(b.assets ?? {})]);
    for (const n of names) {
      const la = assets.find((a) => a.name === n), ra = r.assets.get(n), ba = b.assets?.[n];
      const ls = la ? la.sha ?? "new" : undefined;
      if (ls === ra) { if (la) keep.push(la); continue; }
      if (ls === ba) {
        // other device changed or removed it
        if (ra) { down.push({ name: n, sha: ra, bytes: unb64(await blobB64(ra)) }); pulled = true; }
        else if (la) { gone.push(la.key); pulled = true; }
      } else if (ra === ba || !ra) {
        if (la) keep.push(la);
        push = true;
      } else {
        // changed on both: this device's file stays
        if (la) keep.push(la);
        push = true;
      }
    }

    const target = folderFor(final, rFolder);
    if (target !== rFolder) push = true;
    let up: { key: string; sha: string }[] = [];
    if (push) {
      // downloaded assets are part of the upload set too (already on GitHub, so nothing is re-sent)
      const all = [...keep, ...down.map((d) => ({ key: `${p.id}/${d.name}`, projectId: p.id, name: d.name, mime: mimeFor(d.name), blob: new Blob([d.bytes as BlobPart]), size: d.bytes.length, updated: Date.now(), sha: d.sha }) as AssetRec)];
      up = await writeProject(final, target, all, [rFolder!]);
      rep.sent++;
    } else {
      final.sync = { repo: c.repo, path: rFolder, main: r.json, code: r.code, lastSync: Date.now(), vars: Object.fromEntries([...r.vars].filter(([, x]) => x.json).map(([k, x]) => [k, x.json!])), assets: Object.fromEntries(r.assets) };
    }
    if (pulled) {
      final.updated = Date.now();
      rep.received++;
      rep.changedIds.push(p.id);
      if (varsArrived.length) rep.newVariations[fullName(final)] = varsArrived.length;
      if (final.activeVariation && !final.variations!.some((v) => v.id === final.activeVariation)) final.activeVariation = undefined;
    }
    plans.push({ project: final, assetsDown: down, assetsGone: gone, assetsUp: up });
  }

  // projects only on GitHub: new from the other device
  const localIds = new Set(local.map((p) => p.id));
  for (const [folder, f] of folders) {
    if (!f.json || !f.code || !f.id || localIds.has(f.id) || byId.get(f.id) !== folder) continue;
    const rr = await readRemote(f);
    const p = { ...rr.json, code: rr.code, updated: Date.now() } as Project;
    ensureTag(p);
    if (f.thumb) p.thumb = jpegUrl(await blobB64(f.thumb));
    const vars: Variation[] = [];
    for (const [, x] of f.vars) if (x.json) vars.push(await readVar(x));
    // older layout kept variations inside project.json
    p.variations = vars.length ? vars.sort((a, b2) => a.created - b2.created) : (rr.json.variations ?? []);
    p.sync = { repo: c.repo, path: folder, main: f.json, code: f.code, lastSync: Date.now(), vars: Object.fromEntries([...f.vars].filter(([, x]) => x.json).map(([k, x]) => [k, x.json!])), assets: Object.fromEntries(f.assets) };
    const down: Plan["assetsDown"] = [];
    for (const [name, sha] of f.assets) down.push({ name, sha, bytes: unb64(await blobB64(sha)) });
    plans.push({ project: p, assetsDown: down, assetsGone: [], assetsUp: [] });
    rep.added++;
  }

  // ---- one commit for everything
  if (entries.length) {
    const t = await api<{ sha: string }>(c, "/git/trees", { method: "POST", body: JSON.stringify({ base_tree: commitObj.tree.sha, tree: entries }) });
    const parts = [rep.sent && `${rep.sent} updated`, rep.deletedRemote && `${rep.deletedRemote} deleted`].filter(Boolean).join(", ");
    const commit = await api<{ sha: string }>(c, "/git/commits", { method: "POST", body: JSON.stringify({ message: `Sync from ${otherDevice() === "PC" ? "iPad" : "PC"}: ${parts || "tidy"}`, tree: t.sha, parents: [headCommit] }) });
    await api(c, `/git/refs/heads/${c.branch}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha }) });
  }

  // ---- only now change this device
  for (const pl of plans) {
    const p = pl.project!;
    if (pl.drop) {
      await store.remove(p.id);
      for (const a of await assetStore.list(p.id)) await assetStore.remove(a.key);
      rep.changedIds.push(p.id);
      continue;
    }
    await store.put(p);
    for (const k of pl.assetsGone) await assetStore.remove(k);
    for (const d of pl.assetsDown) {
      const mime = mimeFor(d.name);
      await assetStore.put({ key: `${p.id}/${d.name}`, projectId: p.id, name: d.name, mime, blob: new Blob([d.bytes as BlobPart], { type: mime }), size: d.bytes.length, updated: Date.now(), sha: d.sha });
    }
    for (const u of pl.assetsUp) {
      const rec = (await assetStore.list(p.id)).find((a) => a.key === u.key);
      if (rec) await assetStore.put({ ...rec, sha: u.sha });
    }
  }
  setTombs(tombs().filter((f) => !queued.has(f)));
  return rep;
}

export async function testConfig(c: SyncConfig): Promise<string> {
  try {
    await api(c, "");
  } catch (e) {
    const m = (e as Error).message;
    if (/GitHub 404/.test(m)) throw new Error(`Repository ${c.repo} not found, or the token cannot see it (check the token's repository access)`);
    if (/GitHub 401/.test(m)) throw new Error("The token was not accepted (check it was copied in full and has not expired)");
    throw e;
  }
  await ensureBranch(c);
  return "Connected";
}
