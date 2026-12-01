// Local project storage in IndexedDB (works offline on iPad and PC).
import type { AssetRec, Project } from "./model";

const DB = "appls";
const STORE = "projects";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      if (!db.objectStoreNames.contains("assets")) db.createObjectStore("assets", { keyPath: "key" }).createIndex("projectId", "projectId");
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>, storeName = STORE): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(storeName, mode);
    const req = fn(t.objectStore(storeName));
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

export const assetStore = {
  list: (projectId: string) =>
    tx<AssetRec[]>("readonly", (s) => s.index("projectId").getAll(projectId) as IDBRequest<AssetRec[]>, "assets").then((a) => a.sort((x, y) => x.name.localeCompare(y.name))),
  put: (a: AssetRec) => tx("readwrite", (s) => s.put(a), "assets"),
  remove: (key: string) => tx("readwrite", (s) => s.delete(key), "assets"),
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
