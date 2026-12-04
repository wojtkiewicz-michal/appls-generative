// Main-thread wrapper around the sketch worker, with a timeout that restarts it.
import type { SketchResult } from "../model";
import type { RunRequest } from "./worker";
import type { AssetPayload } from "../assets";

const TIMEOUT_MS = 8000;

export class Runner {
  private worker!: Worker;
  private seq = 0;
  private pending = new Map<number, (r: SketchResult) => void>();
  private timer: number | undefined;
  private assets: AssetPayload[] = [];

  /** Send project assets to the worker once (and again if it restarts). */
  setAssets(items: AssetPayload[]) {
    this.assets = items;
    this.worker.postMessage({ type: "assets", items });
  }

  constructor() {
    this.spawn();
  }

  private spawn() {
    this.worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    this.worker.onmessage = (e: MessageEvent<{ id: number; result: SketchResult }>) => {
      const cb = this.pending.get(e.data.id);
      this.pending.delete(e.data.id);
      window.clearTimeout(this.timer);
      cb?.(e.data.result);
    };
    if (this.assets?.length) this.worker.postMessage({ type: "assets", items: this.assets });
  }

  /** Stop the worker for good (used by the separate Motion runner when it is no longer needed). */
  dispose() {
    window.clearTimeout(this.timer);
    this.worker.terminate();
    for (const cb of this.pending.values()) cb({ ok: false, error: "superseded", log: [], params: [], layers: [], sheet: { w: 0, h: 0, margin: 0, paper: "#ffffff" }, ms: 0 });
    this.pending.clear();
  }

  run(req: Omit<RunRequest, "id">): Promise<SketchResult> {
    const id = ++this.seq;
    // only the latest run matters: drop older callbacks
    for (const [k, cb] of this.pending) {
      cb({ ok: false, error: "superseded", log: [], params: [], layers: [], sheet: req.sheet, ms: 0 });
      this.pending.delete(k);
    }
    return new Promise((resolve) => {
      this.pending.set(id, resolve);
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => {
        // runaway sketch: kill and restart the worker
        this.worker.terminate();
        this.spawn();
        this.pending.delete(id);
        resolve({ ok: false, error: `Stopped after ${TIMEOUT_MS / 1000} s. Is there an endless loop?`, log: [], params: [], layers: [], sheet: req.sheet, ms: TIMEOUT_MS });
      }, TIMEOUT_MS);
      this.worker.postMessage({ ...req, id });
    });
  }
}
