import "./styles.css";
import type { EditorView } from "@codemirror/view";
import { createEditor, setCode } from "./editor";
import { FORMATS, type LayerData, type ParamDef, type Project, type SketchResult } from "./model";
import { Runner } from "./runtime/runner";
import { store, requestPersistence } from "./store";
import { newProject } from "./project";
import { drawSheet, type Bbox, type View } from "./render/draw";
import { DEFAULT_PLOT, estimatePlot, fmtDuration, type PlotSettings } from "./plot";
import { openExport } from "./ui/exportSheet";
import { openProjects } from "./ui/projectsSheet";
import { h, clear } from "./ui/dom";

// ------------------------------------------------------------------ state
let project!: Project;
let result: SketchResult | null = null;
let lastGood: SketchResult | null = null;
const runner = new Runner();
let editor!: EditorView;
let paramSig = "";
const plotSettings: PlotSettings = { ...DEFAULT_PLOT, ...JSON.parse(localStorage.getItem("appls.plot") || "{}") };

// ------------------------------------------------------------------ layout
const app = document.getElementById("app")!;

const nameBtn = h("button", { class: "btn small", title: "Projects" }, "");
const codeToggle = h("button", { class: "btn small codeToggle" }, "Code");
const statusEl = h("span", { class: "muted hide-sm", style: "font-size:12px" }, "");
const exportBtn = h("button", { class: "btn primary" }, "Export");
const track = h("div", { class: "seg", role: "group", "aria-label": "Output track" }, [
  h("button", { class: "on" }, "Plot"),
  h("button", { disabled: "", title: "Print track arrives at G4" }, "Print"),
  h("button", { disabled: "", title: "Animate track arrives at G5. Video export is in Export." }, "Animate"),
]);
const header = h("header", { class: "top" }, [
  h("span", { class: "brand" }, "APPLS"),
  h("span", { class: "divider" }),
  nameBtn,
  codeToggle,
  h("span", { class: "spacer" }),
  track,
  h("span", { class: "spacer" }),
  statusEl,
  exportBtn,
]);

const editorHost = h("div", { class: "editor" });
const consoleEl = h("div", { class: "console" }, "");
const codePanel = h("section", { class: "code", "aria-label": "Code" }, [
  h("div", { class: "tabs" }, [h("span", { class: "tab" }, "sketch.ts"), h("span", { class: "spacer" }), h("span", { class: "label", style: "padding-bottom:11px" }, "Live")]),
  editorHost,
  consoleEl,
]);

const canvas = h("canvas") as HTMLCanvasElement;
const viewEl = h("div", { class: "view" }, [canvas]);
const sheetLabel = h("span", {}, "");
const statusLine = h("div", { class: "status" }, "");
const stage = h("section", { class: "stage", "aria-label": "Sheet" }, [
  h("div", { class: "bar" }, [
    sheetLabel,
    h("span", { class: "spacer" }),
    h("button", { class: "btn small", onclick: () => fit() }, "Fit"),
    h("button", { class: "btn small", onclick: () => zoomTo(window.devicePixelRatio ? 96 / 25.4 : 3.78) }, "100%"),
    h("button", { class: "btn small", "aria-label": "Zoom out", onclick: () => zoomBy(1 / 1.4) }, "−"),
    h("button", { class: "btn small", "aria-label": "Zoom in", onclick: () => zoomBy(1.4) }, "+"),
  ]),
  viewEl,
  statusLine,
]);

const paramsSec = h("section");
const seedSec = h("section");
const presetsSec = h("section");
const layersSec = h("section");
const plotSec = h("section");
const inspector = h("aside", { class: "inspector", "aria-label": "Inspector" }, [paramsSec, seedSec, presetsSec, layersSec, plotSec]);

app.append(header, h("main", { class: "work" }, [codePanel, stage, inspector]));

codeToggle.onclick = () => codePanel.classList.toggle("open");
nameBtn.onclick = () =>
  openProjects({
    current: project,
    open: async (p) => { await loadProject(p); },
    create: async (p) => { await store.put(p); await loadProject(p); },
  });
exportBtn.onclick = () => {
  if (!lastGood) return;
  openExport({ project, result: lastGood, onVersion: () => scheduleSave() });
};

// ------------------------------------------------------------------ preview
let view: View = { scale: 1, ox: 0, oy: 0 };
let raf = 0;
function requestDraw() {
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(drawPreview);
}

function resizeCanvas() {
  const r = viewEl.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(r.width * dpr));
  canvas.height = Math.max(1, Math.round(r.height * dpr));
}

function drawPreview() {
  const ctx = canvas.getContext("2d")!;
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0b0b0b";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!project) return;
  const v: View = { scale: view.scale * dpr, ox: view.ox * dpr, oy: view.oy * dpr };
  const layers: LayerData[] = lastGood?.layers ?? [];
  drawSheet(ctx, project.sheet, layers, v, { clip: visibleMm(), minWidthPx: 0.7 });
  // margin guide
  ctx.strokeStyle = "rgba(0,0,0,0.12)";
  ctx.setLineDash([4 * dpr, 4 * dpr]);
  ctx.lineWidth = 1;
  const m = project.sheet.margin;
  ctx.strokeRect(v.ox + m * v.scale, v.oy + m * v.scale, (project.sheet.w - 2 * m) * v.scale, (project.sheet.h - 2 * m) * v.scale);
  ctx.setLineDash([]);
  scheduleEstimate();
}

function visibleMm(): Bbox {
  const r = viewEl.getBoundingClientRect();
  const s = project.sheet;
  return {
    x0: Math.max(0, -view.ox / view.scale),
    y0: Math.max(0, -view.oy / view.scale),
    x1: Math.min(s.w, (r.width - view.ox) / view.scale),
    y1: Math.min(s.h, (r.height - view.oy) / view.scale),
  };
}

function fit() {
  const r = viewEl.getBoundingClientRect();
  const s = project.sheet;
  const pad = 32;
  const k = Math.min((r.width - pad * 2) / s.w, (r.height - pad * 2) / s.h);
  view = { scale: k, ox: (r.width - s.w * k) / 2, oy: (r.height - s.h * k) / 2 };
  requestDraw();
}
function zoomAt(k: number, cx: number, cy: number) {
  const ns = Math.min(80, Math.max(0.05, view.scale * k));
  const f = ns / view.scale;
  view = { scale: ns, ox: cx - (cx - view.ox) * f, oy: cy - (cy - view.oy) * f };
  requestDraw();
}
function zoomBy(k: number) {
  const r = viewEl.getBoundingClientRect();
  zoomAt(k, r.width / 2, r.height / 2);
}
function zoomTo(scale: number) {
  zoomBy(scale / view.scale);
}

viewEl.addEventListener("wheel", (e) => {
  e.preventDefault();
  const r = viewEl.getBoundingClientRect();
  if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top);
  else {
    view.ox -= e.deltaX;
    view.oy -= e.deltaY;
    requestDraw();
  }
}, { passive: false });

const pointers = new Map<number, { x: number; y: number }>();
let pinchDist = 0;
viewEl.addEventListener("pointerdown", (e) => {
  viewEl.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
  }
});
viewEl.addEventListener("pointermove", (e) => {
  const prev = pointers.get(e.pointerId);
  if (!prev) return;
  const cur = { x: e.clientX, y: e.clientY };
  pointers.set(e.pointerId, cur);
  if (pointers.size === 1) {
    view.ox += cur.x - prev.x;
    view.oy += cur.y - prev.y;
    requestDraw();
  } else if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    const r = viewEl.getBoundingClientRect();
    if (pinchDist > 0) zoomAt(d / pinchDist, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top);
    pinchDist = d;
  }
});
const endPointer = (e: PointerEvent) => {
  pointers.delete(e.pointerId);
  pinchDist = 0;
};
viewEl.addEventListener("pointerup", endPointer);
viewEl.addEventListener("pointercancel", endPointer);
viewEl.addEventListener("dblclick", () => fit());

new ResizeObserver(() => {
  const first = canvas.width <= 1;
  resizeCanvas();
  if (first && project) fit();
  else requestDraw();
}).observe(viewEl);

// ------------------------------------------------------------------ plot estimate (what is on screen)
let estTimer = 0;
let lastEst: ReturnType<typeof estimatePlot> | null = null;
function scheduleEstimate() {
  clearTimeout(estTimer);
  estTimer = window.setTimeout(() => {
    if (!lastGood) return;
    lastEst = estimatePlot(lastGood.layers, visibleMm(), plotSettings);
    const zoom = Math.round((view.scale / (96 / 25.4)) * 100);
    clear(statusLine).append(
      h("span", { style: "color:#ECE9E3" }, "On screen"),
      h("span", {}, `${lastEst.paths} paths`),
      h("span", {}, `Plot ${fmtDuration(lastEst.seconds)}`),
      h("span", {}, `Pen down ${(lastEst.down / 1000).toFixed(1)} m · up ${(lastEst.up / 1000).toFixed(1)} m`),
      h("span", { class: "spacer" }),
      h("span", {}, `Zoom ${zoom}%`),
    );
    renderLayers();
  }, 120);
}

// ------------------------------------------------------------------ running sketches
let runQueued = false;
let running = false;
async function run() {
  if (running) {
    runQueued = true;
    return;
  }
  running = true;
  const r = await runner.run({ code: project.code, values: project.params, seed: project.seed, sheet: project.sheet, styles: project.styles });
  running = false;
  if (r.error === "superseded") return;
  result = r;
  if (r.ok) {
    lastGood = r;
    const sig = JSON.stringify(r.params.map((p) => [p.name, p.kind, p.min, p.max]));
    if (sig !== paramSig) {
      paramSig = sig;
      renderParams();
    }
    renderLayers();
    requestDraw();
  }
  renderConsole();
  if (runQueued) {
    runQueued = false;
    run();
  }
}

function renderConsole() {
  clear(consoleEl);
  if (!result) return;
  if (!result.ok) consoleEl.append(h("div", { class: "err" }, result.error ?? "Error"));
  for (const line of result.log) consoleEl.append(h("div", {}, line));
  if (result.ok) {
    const n = result.layers.reduce((a, l) => a + l.paths.length, 0);
    consoleEl.append(h("div", {}, `Rendered ${n} paths · ${result.layers.length} pens · ${Math.round(result.ms)} ms`));
  }
}

// ------------------------------------------------------------------ inspector
function shortDur(sec: number) {
  const m = Math.round(sec / 60);
  return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
}

function fmtNum(v: number, d: ParamDef) {
  const step = d.step ?? 0.01;
  const dec = step >= 1 ? 0 : Math.min(4, Math.ceil(-Math.log10(step)));
  return v.toFixed(dec) + (d.unit ? ` ${d.unit}` : "");
}

function renderParams() {
  clear(paramsSec).append(h("div", { class: "head" }, [h("span", { class: "label" }, "Parameters"), h("span", { class: "muted", style: "font-size:12px" }, "from code")]));
  const defs = lastGood?.params ?? [];
  if (!defs.length) paramsSec.append(h("span", { class: "muted", style: "font-size:12px" }, "Add param('Name', value) in the code to get sliders here."));
  for (const d of defs) {
    const cur = project.params[d.name] ?? d.default;
    if (d.kind === "number") {
      const val = h("span", { class: "val" }, fmtNum(cur as number, d));
      const input = h("input", { type: "range", min: String(d.min), max: String(d.max), step: String(d.step), value: String(cur) }) as HTMLInputElement;
      input.oninput = () => {
        project.params[d.name] = parseFloat(input.value);
        val.textContent = fmtNum(parseFloat(input.value), d);
        project.activePreset = undefined;
        run();
        scheduleSave();
      };
      const name = h("span", { title: "Double-click to reset" }, d.name);
      name.ondblclick = () => {
        delete project.params[d.name];
        input.value = String(d.default);
        val.textContent = fmtNum(d.default as number, d);
        run();
        scheduleSave();
      };
      paramsSec.append(h("label", { class: "param" }, [h("span", { class: "row" }, [name, val]), input]));
    } else if (d.kind === "boolean") {
      const cb = h("input", { type: "checkbox" }) as HTMLInputElement;
      cb.checked = cur as boolean;
      cb.onchange = () => { project.params[d.name] = cb.checked; run(); scheduleSave(); };
      paramsSec.append(h("label", { class: "toggle" }, [cb, h("span", {}, d.name)]));
    } else {
      const c = h("input", { type: "color", value: cur as string }) as HTMLInputElement;
      c.oninput = () => { project.params[d.name] = c.value; run(); scheduleSave(); };
      paramsSec.append(h("label", { class: "toggle" }, [c, h("span", {}, d.name)]));
    }
  }
}

function renderSeed() {
  const input = h("input", { class: "field mono", value: String(project.seed), inputmode: "numeric", style: "width:100%;font-size:12px" }) as HTMLInputElement;
  input.onchange = () => {
    project.seed = parseInt(input.value, 10) || 0;
    run();
    scheduleSave();
  };
  const rnd = h("button", { class: "btn" }, "Randomise");
  rnd.onclick = () => {
    project.seed = Math.floor(Math.random() * 10000);
    input.value = String(project.seed);
    project.activePreset = undefined;
    run();
    scheduleSave();
    renderPresets();
  };
  clear(seedSec).append(
    h("span", { class: "label" }, "Seed"),
    h("div", { style: "display:flex;gap:8px" }, [h("div", { style: "flex:1" }, [input]), rnd]),
  );
}

function renderPresets() {
  clear(presetsSec).append(h("span", { class: "label" }, "Presets"));
  for (const p of project.presets ?? []) {
    const del = h("span", { class: "x", role: "button", "aria-label": `Delete ${p.name}` }, "×");
    const b = h("button", { class: "preset" + (project.activePreset === p.name ? " on" : "") }, [
      h("span", {}, p.name),
      h("span", { style: "display:flex;gap:6px;align-items:center" }, [h("span", { class: "mono muted" }, `seed ${p.seed}`), del]),
    ]);
    b.onclick = (e) => {
      if (e.target === del) {
        if (!confirm(`Delete preset “${p.name}”?`)) return;
        project.presets = project.presets!.filter((q) => q !== p);
      } else {
        project.params = { ...p.params };
        project.seed = p.seed;
        project.activePreset = p.name;
        renderParams();
        renderSeed();
        run();
      }
      renderPresets();
      scheduleSave();
    };
    presetsSec.append(b);
  }
  const save = h("button", { class: "btn", style: "border-style:dashed;color:#A29E96" }, "Save current as preset");
  save.onclick = () => {
    const name = prompt("Preset name", `Preset ${(project.presets?.length ?? 0) + 1}`);
    if (!name) return;
    project.presets = (project.presets ?? []).filter((q) => q.name !== name);
    project.presets.push({ name, seed: project.seed, params: { ...project.params } });
    project.activePreset = name;
    renderPresets();
    scheduleSave();
  };
  presetsSec.append(save);
}

function renderLayers() {
  clear(layersSec).append(h("span", { class: "label" }, "Layers and pens"));
  const layers = lastGood?.layers ?? [];
  layers.forEach((l, i) => {
    const c = h("input", { type: "color", value: l.color, "aria-label": `${l.name} colour` }) as HTMLInputElement;
    c.oninput = () => {
      project.styles[l.name] = { ...project.styles[l.name], color: c.value };
      l.color = c.value;
      requestDraw();
      scheduleSave();
    };
    const w = h("input", { class: "field", value: String(l.width), inputmode: "decimal", "aria-label": `${l.name} nib width in mm` }) as HTMLInputElement;
    w.onchange = () => {
      const v = parseFloat(w.value);
      if (!(v > 0)) return;
      project.styles[l.name] = { ...project.styles[l.name], width: v };
      l.width = v;
      requestDraw();
      scheduleSave();
    };
    const t = lastEst?.perLayer.find((p) => p.name === l.name);
    layersSec.append(
      h("div", { class: "layer" }, [
        c,
        h("span", {}, `${i + 1} · ${l.name}`),
        h("span", { style: "display:flex;align-items:center;gap:4px" }, [w, h("span", { class: "muted", style: "font-size:11px" }, "mm")]),
        h("span", { class: "mono muted", style: "text-align:right" }, t ? shortDur(t.seconds) : "–"),
      ]),
    );
  });
}

function renderPlotSettings() {
  const num = (k: keyof PlotSettings, label: string, unit: string) => {
    const i = h("input", { class: "field mono", value: String(plotSettings[k]), inputmode: "decimal", style: "width:64px;font-size:12px" }) as HTMLInputElement;
    i.onchange = () => {
      const v = parseFloat(i.value);
      if (v > 0) {
        plotSettings[k] = v;
        localStorage.setItem("appls.plot", JSON.stringify(plotSettings));
        scheduleEstimate();
      }
    };
    return [h("span", { class: "muted" }, label), h("span", { style: "display:flex;gap:6px;align-items:center" }, [i, h("span", { class: "muted", style: "font-size:11px" }, unit)])];
  };
  clear(plotSec).append(
    h("span", { class: "label" }, "Plotter speeds"),
    h("div", { class: "formgrid", style: "grid-template-columns:1fr auto" }, [
      ...num("drawSpeed", "Drawing", "mm/s"),
      ...num("travelSpeed", "Travel", "mm/s"),
      ...num("liftTime", "Pen lift", "s"),
      ...num("penChange", "Pen change", "s"),
    ]),
  );
}

// ------------------------------------------------------------------ saving
let saveTimer = 0;
function scheduleSave() {
  statusEl.textContent = "Saving…";
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(async () => {
    project.updated = Date.now();
    project.thumb = makeThumb();
    await store.put(project);
    statusEl.textContent = `Saved · ${navigator.onLine ? "online" : "offline"}`;
  }, 700);
}

function makeThumb(): string | undefined {
  if (!lastGood) return project.thumb;
  const s = project.sheet;
  const k = 200 / Math.max(s.w, s.h);
  const c = document.createElement("canvas");
  c.width = Math.round(s.w * k);
  c.height = Math.round(s.h * k);
  drawSheet(c.getContext("2d")!, s, lastGood.layers, { scale: k, ox: 0, oy: 0 }, { minWidthPx: 0.5 });
  return c.toDataURL("image/jpeg", 0.8);
}

async function loadProject(p: Project) {
  project = p;
  localStorage.setItem("appls.current", p.id);
  lastGood = null;
  result = null;
  paramSig = "";
  nameBtn.textContent = p.name;
  const fmt = p.format && p.format !== "Custom" ? `${p.format} · ` : "";
  sheetLabel.textContent = `${fmt}${p.sheet.w} × ${p.sheet.h} mm · margin ${p.sheet.margin} mm`;
  if (editor) setCode(editor, p.code);
  else editor = createEditor(editorHost, p.code, (code) => { project.code = code; debouncedRun(); scheduleSave(); });
  renderParams();
  renderSeed();
  renderPresets();
  renderLayers();
  renderPlotSettings();
  statusEl.textContent = `Saved · ${navigator.onLine ? "online" : "offline"}`;
  resizeCanvas();
  fit();
  await run();
}

let runTimer = 0;
function debouncedRun() {
  clearTimeout(runTimer);
  runTimer = window.setTimeout(run, 250);
}

// ------------------------------------------------------------------ boot
(async () => {
  requestPersistence();
  const all = await store.list();
  let p = all.find((q) => q.id === localStorage.getItem("appls.current")) ?? all[0];
  if (!p) {
    const [w, hh] = FORMATS.A1;
    p = newProject("Flow Fields 01", { w, h: hh, margin: 40, paper: "#F2EEE6" }, "A1", "Flow field");
    p.seed = 1184;
    await store.put(p);
  }
  await loadProject(p);
  window.addEventListener("online", () => (statusEl.textContent = "Saved · online"));
  window.addEventListener("offline", () => (statusEl.textContent = "Saved · offline"));
  if ("serviceWorker" in navigator && import.meta.env.PROD) navigator.serviceWorker.register("./sw.js").catch(() => {});
})();

