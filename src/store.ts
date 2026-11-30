// Local project storage in IndexedDB (works offline on iPad and PC).
import type { Project } from "./model";

const DB = "appls";
const STORE = "projects";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "id" });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const store = {
  list: () => tx<Project[]>("readonly", (s) => s.getAll() as IDBRequest<Project[]>).then((ps) => ps.sort((a, b) => b.updated - a.updated)),
  get: (id: string) => tx<Project | undefined>("readonly", (s) => s.get(id) as IDBRequest<Project | undefined>),
  put: (p: Project) => tx("readwrite", (s) => s.put(p)),
  remove: (id: string) => tx("readwrite", (s) => s.delete(id)),
};

/** Ask the browser not to evict our data (granted automatically for Home Screen apps on iPad). */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

export function slug(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "untitled";
}
