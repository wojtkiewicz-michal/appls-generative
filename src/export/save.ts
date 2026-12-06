// Where exported files go.
// PC (Chrome/Edge): a folder you choose once; files are written straight into
//   <folder>/projects/<project>/exports/<plot|print|video>/ while they are encoded.
// iPad / no folder: files are kept in memory and handed to the share sheet or downloaded.
import type { Sink } from "./jpeg";

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: string }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: string }) => Promise<PermissionState>;
};

const HDB = "appls-handles";
function hdb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(HDB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("h");
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function hget(): Promise<DirHandle | undefined> {
  const db = await hdb();
  return new Promise((res) => {
    const q = db.transaction("h").objectStore("h").get("root");
    q.onsuccess = () => res(q.result);
    q.onerror = () => res(undefined);
  });
}
async function hset(h: DirHandle | null) {
  const db = await hdb();
  await new Promise<void>((res) => {
    const t = db.transaction("h", "readwrite");
    if (h) t.objectStore("h").put(h, "root");
    else t.objectStore("h").delete("root");
    t.oncomplete = () => res();
  });
}

export const canUseFolder = () => typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === "function";

let root: DirHandle | undefined;

export async function loadFolder(): Promise<string | null> {
  if (!canUseFolder()) return null;
  root = await hget();
  return root?.name ?? null;
}

export async function chooseFolder(): Promise<string | null> {
  const picker = (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker;
  try {
    root = await picker({ id: "appls-exports", mode: "readwrite" });
    await hset(root);
    return root.name;
  } catch {
    return root?.name ?? null;
  }
}

/** The chosen folder (PC), after loadFolder or chooseFolder. */
export const rootDir = (): FileSystemDirectoryHandle | undefined => root;

export async function forgetFolder() {
  root = undefined;
  await hset(null);
}

/** Call from a click handler, before long work: makes sure we may write to the folder. */
export async function ensureFolderPermission(): Promise<boolean> {
  if (!root) return false;
  try {
    if ((await root.queryPermission?.({ mode: "readwrite" })) === "granted") return true;
    return (await root.requestPermission?.({ mode: "readwrite" })) === "granted";
  } catch {
    return false;
  }
}

export interface Saved {
  name: string;
  path?: string; // when written to the folder
  blob?: Blob; // when kept in memory
  bytes: number;
}

export interface Output {
  sink: Sink;
  finish(): Promise<Saved>;
  abort(): Promise<void>;
}

export async function openOutput(dirs: string[], name: string, mime: string, useFolder: boolean): Promise<Output> {
  let bytes = 0;
  if (useFolder && root) {
    let d: FileSystemDirectoryHandle = root;
    for (const part of dirs) d = await d.getDirectoryHandle(part, { create: true });
    const fh = await d.getFileHandle(name, { create: true });
    const w = await (fh as FileSystemFileHandle & { createWritable(): Promise<FileSystemWritableFileStream> }).createWritable();
    return {
      sink: async (c) => {
        bytes += c.length;
        await w.write(c as BlobPart as Uint8Array<ArrayBuffer>);
      },
      finish: async () => {
        await w.close();
        return { name, path: [root!.name, ...dirs, name].join("/"), bytes };
      },
      abort: async () => {
        await w.abort();
      },
    };
  }
  const parts: BlobPart[] = [];
  return {
    sink: (c) => {
      bytes += c.length;
      parts.push(c as BlobPart);
    },
    finish: async () => ({ name, blob: new Blob(parts, { type: mime }), bytes }),
    abort: async () => {
      parts.length = 0;
    },
  };
}

/** Hand an in-memory file to the user: share sheet on iPad, download elsewhere. Call from a tap. */
export async function deliver(s: Saved): Promise<void> {
  if (!s.blob) return;
  const file = new File([s.blob], s.name, { type: s.blob.type });
  const nav = navigator as Navigator & { canShare?: (d: ShareData) => boolean };
  const touch = matchMedia("(pointer: coarse)").matches;
  if (touch && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: s.name });
      return;
    } catch (e) {
      if ((e as Error).name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(s.blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = s.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function fmtBytes(n: number): string {
  if (n > 1e9) return (n / 1e9).toFixed(2) + " GB";
  if (n > 1e6) return (n / 1e6).toFixed(1) + " MB";
  if (n > 1e3) return (n / 1e3).toFixed(0) + " KB";
  return n + " B";
}
