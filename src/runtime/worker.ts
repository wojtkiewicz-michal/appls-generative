// Runs user sketches off the main thread so a bad loop never freezes the app.
import { transform } from "sucrase";
import type { LayerStyle, ParamValue, SheetSpec, SketchResult } from "../model";
import { MODULE, Sketch, beginRun, clearMemo, setAssets, type SketchDef } from "./api";
import type { AssetPayload } from "../assets";

export interface RunRequest {
  id: number;
  code: string;
  values: Record<string, ParamValue>;
  seed: number;
  sheet: SheetSpec;
  styles: Record<string, Partial<LayerStyle>>;
  /** Motion mode: seconds into the animation (s.time). */
  time?: number;
  motion?: boolean;
}

// Compiled code is kept, so a Motion animation (one run per frame) does not re-compile every frame.
let lastCode = "";
let lastJs = "";

self.onmessage = (e: MessageEvent<RunRequest | { type: "assets"; items: AssetPayload[] }>) => {
  if ("type" in e.data && e.data.type === "assets") {
    setAssets(e.data.items);
    return;
  }
  const req = e.data as RunRequest;
  const t0 = performance.now();
  const ctx = beginRun(req.values);
  const result: SketchResult = { ok: false, log: ctx.log, params: ctx.defs, layers: [], sheet: req.sheet, ms: 0, guides: ctx.guides };
  try {
    if (req.code !== lastCode) {
      lastJs = transform(req.code, { transforms: ["typescript", "imports"], production: true }).code;
      lastCode = req.code;
      clearMemo();
    }
    const js = lastJs;
    const mod: { exports: Record<string, unknown> } = { exports: {} };
    const req2 = (name: string) => {
      if (name === "appls") return MODULE;
      throw new Error(`Unknown module '${name}'. Only 'appls' can be imported.`);
    };
    new Function("require", "exports", "module", js)(req2, mod.exports, mod);
    const def = (mod.exports.default ?? mod.exports) as SketchDef;
    if (!def || !(def as SketchDef).__appls) throw new Error("The sketch must `export default sketch(...)`.");
    const s = new Sketch(req.sheet, req.seed, { ...(def.opts.layers ?? {}) }, req.time ?? 0, !!req.motion);
    def.fn(s);
    const layers = s.toLayers();
    // UI overrides of colour / width win over code defaults
    for (const l of layers) Object.assign(l, req.styles[l.name] ?? {});
    result.layers = layers;
    result.usesTime = ctx.usesTime;
    result.ok = true;
  } catch (err) {
    const e2 = err as Error;
    result.error = `${e2.name}: ${e2.message}`;
  }
  result.ms = performance.now() - t0;
  (self as unknown as Worker).postMessage({ id: req.id, result });
};
