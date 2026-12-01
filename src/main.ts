import "./styles.css";
import type { EditorView } from "@codemirror/view";
import { createEditor, setCode } from "./editor";
import { DEFAULT_ANIM, FORMATS, type AnimSettings, type LayerData, type ParamDef, type PrintSettings, type Project, type SketchResult, type Track } from "./model";
import { EMPTY_PRINT, drawPrint, plotLayers } from "./brushes/render";
import { renderPrintPanel } from "./ui/printPanel";
import { renderAnimPanel } from "./ui/animPanel";
import { Painter } from "./anim/painter";
import { buildTimeline, type Timeline } from "./anim/timeline";
import { renderScore } from "./audio/score";
import { getConfig, pullAll, pushProject } from "./sync";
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
const trackBtns: Record<Track, HTMLElement> = {
  plot: h("button", { onclick: () => setTrack("plot") }, "Plot"),
  print: h("button", { onclick: () => setTrack("print") }, "Print"),
  animate: h("button", { onclick: () => setTrack("animate") }, "Animate"),
};
const track = h("div", { class: "seg", role: "group", "aria-label": "Output track" }, Object.values(trackBtns));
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
const playBtn = h("button", { class: "btn small", "aria-label": "Play" }, "Play");
const scrub = h("input", { type: "range", min: "0", max: "30", step: "0.01", value: "0", "aria-label": "Time" }) as HTMLInputElement;
const timeLabel = h("span", { class: "mono muted" }, "0.0 s");
const transport = h("div", { class: "transport", style: "display:none" }, [playBtn, scrub, timeLabel]);
stage.insertBefore(transport, statusLine);

const paramsSec = h("section");
const seedSec = h("section");
const presetsSec = h("section");
const layersSec = h("section");
const plotSec = h("section");
const printSec = h("section");
const animSec = h("section");
const inspector = h("aside", { class: "inspector", "aria-label": "Inspector" }, [paramsSec, seedSec, presetsSec, layersSec, plotSec]);

app.append(header, h("main", { class: "work" }, [codePanel, stage, inspector]));

codeToggle.onclick = () => codePanel.classList.toggle("open");
nameBtn.onclick = () =>
  openProjects({
    current: project,
    sync: syncNow,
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

function deviceView(): View {
  const dpr = window.devicePixelRatio || 1;
  return { scale: view.scale * dpr, ox: view.ox * dpr, oy: view.oy * dpr };
}

function drawPreview() {
  const ctx = canvas.getContext("2d")!;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#0b0b0b";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!project) return;
  const tr = project.track ?? "plot";
  if (tr === "animate") {
    drawAnimFrame(ctx);
    return;
  }
  const v = deviceView();
  if (tr === "print") drawPrintPreview(ctx, v);
  else drawSheet(ctx, project.sheet, plotCache(), v, { clip: visibleMm(), minWidthPx: 0.7 });
  // margin guide
  const dpr = window.devicePixelRatio || 1;
  ctx.strokeStyle = "rgba(0,0,0,0.12)";
  ctx.setLineDash([4 * dpr, 4 * dpr]);
  ctx.lineWidth = 1;
  const m = project.sheet.margin;
  ctx.strokeRect(v.ox + m * v.scale, v.oy + m * v.scale, (project.sheet.w - 2 * m) * v.scale, (project.sheet.h - 2 * m) * v.scale);
  ctx.setLineDash([]);
  scheduleEstimate();
}

// ---------------- plot track: what the plotter will draw (brushes as lines, one pen per colour)
let resultId = 0;
let plotMemo: { key: string; layers: LayerData[] } | null = null;
function printSettings(): PrintSettings {
  project.print ??= { ...EMPTY_PRINT, brush: {}, colour: {}, custom: {} };
  return project.print;
}
function plotCache(): LayerData[] {
  if (!lastGood) return [];
  const key = resultId + JSON.stringify(project.print ?? {});
  if (plotMemo?.key !== key) plotMemo = { key, layers: plotLayers(lastGood.layers, project.print) };
  return plotMemo.layers;
}

// ---------------- print track: brushes are slow, so render once the view settles
let printBmp: { c: HTMLCanvasElement; v: View; key: string } | null = null;
let printTimer = 0;
function drawPrintPreview(ctx: CanvasRenderingContext2D, v: View) {
  const key = resultId + JSON.stringify(project.print ?? {}) + JSON.stringify(project.sheet);
  if (printBmp && printBmp.key === key) {
    const k = v.scale / printBmp.v.scale;
    ctx.drawImage(printBmp.c, v.ox - printBmp.v.ox * k, v.oy - printBmp.v.oy * k, printBmp.c.width * k, printBmp.c.height * k);
    if (k === 1 && v.ox === printBmp.v.ox && v.oy === printBmp.v.oy && printBmp.c.width === canvas.width && printBmp.c.height === canvas.height) return;
  } else drawSheet(ctx, project.sheet, lastGood?.layers ?? [], v, { clip: visibleMm(), minWidthPx: 0.7 });
  clearTimeout(printTimer);
  printTimer = window.setTimeout(() => {
    if ((project.track ?? "plot") !== "print" || !lastGood) return;
    const c = document.createElement("canvas");
    c.width = canvas.width;
    c.height = canvas.height;
    const cv = deviceView();
    const t0 = performance.now();
    drawPrint(c.getContext("2d")!, project.sheet, lastGood.layers, project.print, cv, { clip: visibleMm(), minPx: 0.7 });
    printBmp = { c, v: cv, key };
    statusEl.textContent = `Print preview · ${Math.round(performance.now() - t0)} ms`;
    requestDraw();
  }, 160);
}

// ---------------- animate track: 9:16 preview with sound
const AW = 540, AH = 960;
let tl: Timeline | null = null;
let painter: Painter | null = null;
const animCanvas = document.createElement("canvas");
animCanvas.width = AW;
animCanvas.height = AH;
let playT = 0;
let playing = false;
let clockBase = 0;
let audioCtx: AudioContext | null = null;
let src: AudioBufferSourceNode | null = null;
let audioBuf: AudioBuffer | null = null;
let audioKey = "";

function animSettings(): AnimSettings {
  if (!project.anim || Object.keys(DEFAULT_ANIM).some((k) => !(k in project.anim!))) project.anim = { ...DEFAULT_ANIM, ...(project.anim ?? {}) };
  return project.anim;
}
let scoreTimer = 0;
function prepareScore() {
  // compose in the background so Play starts at once
  clearTimeout(scoreTimer);
  scoreTimer = window.setTimeout(async () => {
    const a = animSettings();
    if (!tl || !a.sound || project.track !== "animate" || playing) return;
    const key = scoreKey(a);
    if (key === audioKey && audioBuf) return;
    audioBuf = await renderScore({ theme: a.theme, length: tl.length, hold: tl.hold, convergence: tl.convergence, seed: a.musicSeed, pace: a.pace, coupling: a.coupling, legibility: a.legibility, strokes: tl.strokes.map((st) => ({ t: st.start, len: st.len, layer: st.layer })) });
    audioKey = key;
  }, 700);
}
function scoreKey(a: AnimSettings) {
  return JSON.stringify([a.theme, a.pace, a.coupling, a.legibility, a.musicSeed, a.length, a.hold, a.order, a.reveal, a.overlap, a.orderSeed, a.seedPoints, a.angle, a.reverse, resultId]);
}
function rebuildAnim() {
  if (!lastGood) return;
  tl = buildTimeline(lastGood.layers, project.sheet, animSettings(), project.print);
  painter = new Painter(AW, AH, project.sheet, tl, animSettings(), lastGood.layers, project.print);
  scrub.max = String(tl.length + tl.hold);
  playT = Math.min(playT, tl.length + tl.hold);
  requestDraw();
  prepareScore();
}
function drawAnimFrame(ctx: CanvasRenderingContext2D) {
  if (!painter) rebuildAnim();
  if (!painter || !tl) return;
  painter.draw(animCanvas.getContext("2d")!, playT);
  const k = Math.min((canvas.width * 0.94) / AW, (canvas.height * 0.94) / AH);
  ctx.drawImage(animCanvas, (canvas.width - AW * k) / 2, (canvas.height - AH * k) / 2, AW * k, AH * k);
  const total = tl.length + tl.hold;
  timeLabel.textContent = `${playT.toFixed(1)} / ${total.toFixed(1)} s`;
  if (!playing || document.activeElement !== scrub) scrub.value = String(playT);
  statusLine.replaceChildren(
    h("span", { style: "color:#ECE9E3" }, "Animate"),
    h("span", {}, `${tl.strokes.length} strokes`),
    h("span", {}, `Convergence ${tl.convergence.map((c) => c.toFixed(1) + " s").join(" · ")}`),
    h("span", { class: "spacer" }),
    h("span", {}, "Preview 540 × 960"),
  );
}
function stopAudio() {
  try { src?.stop(); } catch { /* already stopped */ }
  src = null;
}
function pause() {
  playing = false;
  stopAudio();
  playBtn.textContent = "Play";
}
async function play() {
  if (!tl) rebuildAnim();
  if (!tl) return;
  const a = animSettings();
  const total = tl.length + tl.hold;
  if (playT >= total - 0.05) playT = 0;
  playing = true;
  playBtn.textContent = "Pause";
  if (a.sound) {
    // create and resume inside the tap, before any await (iPad needs this)
    audioCtx ??= new AudioContext();
    const resumed = audioCtx.resume();
    const key = scoreKey(a);
    if (key !== audioKey || !audioBuf) {
      timeLabel.textContent = "Composing…";
      audioBuf = await renderScore({ theme: a.theme, length: tl.length, hold: tl.hold, convergence: tl.convergence, seed: a.musicSeed, pace: a.pace, coupling: a.coupling, legibility: a.legibility, strokes: tl.strokes.map((st) => ({ t: st.start, len: st.len, layer: st.layer })) });
      audioKey = key;
    }
    await resumed;
    if (!playing) return;
    stopAudio();
    src = audioCtx.createBufferSource();
    src.buffer = audioBuf;
    src.connect(audioCtx.destination);
    src.start(0, playT);
    clockBase = audioCtx.currentTime - playT;
  } else clockBase = performance.now() / 1000 - playT;
  const loop = () => {
    if (!playing || !tl) return;
    const now = a.sound && audioCtx ? audioCtx.currentTime : performance.now() / 1000;
    playT = now - clockBase;
    if (playT >= tl.length + tl.hold) {
      playT = tl.length + tl.hold;
      pause();
    }
    drawPreview();
    if (playing) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
playBtn.onclick = () => (playing ? pause() : play());
scrub.oninput = () => {
  if (playing) pause();
  playT = parseFloat(scrub.value);
  requestDraw();
};

// ---------------- tracks and inspector
function setTrack(t: Track) {
  if (project.track === "animate" && t !== "animate") pause();
  project.track = t;
  for (const [k, b] of Object.entries(trackBtns)) b.classList.toggle("on", k === t);
  transport.style.display = t === "animate" ? "" : "none";
  renderInspector();
  requestDraw();
  scheduleSave();
}
function renderInspector() {
  const t = project.track ?? "plot";
  if (t === "plot") inspector.replaceChildren(paramsSec, seedSec, presetsSec, layersSec, plotSec);
  else if (t === "print") {
    renderPrint();
    inspector.replaceChildren(printSec, paramsSec, seedSec, presetsSec);
  } else {
    renderAnimPanel(animSec, animSettings(), (rebuild) => {
      if (playing) pause();
      if (rebuild) rebuildAnim();
      else prepareScore();
      scheduleSave();
    });
    inspector.replaceChildren(animSec, paramsSec, seedSec);
  }
}
function renderPrint() {
  renderPrintPanel(printSec, {
    layers: lastGood?.layers ?? [],
    print: printSettings(),
    paper: project.sheet.paper,
    onChange: () => {
      plotMemo = null;
      painter = null;
      requestDraw();
      scheduleSave();
    },
    setColor: (name, color) => {
      project.styles[name] = { ...project.styles[name], color };
      run();
      scheduleSave();
    },
  });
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
    lastEst = estimatePlot(plotCache(), visibleMm(), plotSettings);
    const zoom = Math.round((view.scale / (96 / 25.4)) * 100);
    clear(statusLine).append(
      h("span", { style: "color:#ECE9E3" }, "On screen"),
      h("span", {}, `${lastEst.paths} paths`),
      h("span", {}, `Plot ${fmtDuration(lastEst.seconds)}`),
      h("span", {}, `Pen down ${(lastEst.down / 1000).toFixed(1)} m · up ${(lastEst.up / 1000).toFixed(1)} m`),
      h("span", { class: "spacer" }),
      h("span", {}, `Zoom ${zoom}%`),
    );
    if ((project.track ?? "plot") === "plot") renderLayers();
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
    const names = JSON.stringify(r.layers.map((l) => l.name));
    const namesChanged = names !== JSON.stringify(lastGood?.layers.map((l) => l.name) ?? []);
    lastGood = r;
    resultId++;
    plotMemo = null;
    if (project.track === "animate") rebuildAnim();
    else painter = null;
    if (project.track === "print" && namesChanged) renderPrint();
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
    if (getConfig()) project.sync = { ...(project.sync ?? {}), dirty: true };
    await store.put(project);
    statusEl.textContent = `Saved · ${navigator.onLine ? "online" : "offline"}`;
    schedulePush();
  }, 700);
}

let pushTimer = 0;
function schedulePush() {
  const cfg = getConfig();
  if (!cfg) return;
  clearTimeout(pushTimer);
  pushTimer = window.setTimeout(async () => {
    if (!navigator.onLine) {
      statusEl.textContent = "Saved · will sync when online";
      return;
    }
    try {
      statusEl.textContent = "Syncing…";
      const p = project;
      await pushProject(cfg, p);
      await store.put(p);
      statusEl.textContent = "Saved · synced to GitHub";
    } catch (e) {
      statusEl.textContent = "Saved · sync failed";
      console.warn(e);
    }
  }, 6000);
}

export async function syncNow(): Promise<string> {
  const cfg = getConfig();
  if (!cfg) return "GitHub sync is not set up";
  const r = await pullAll(cfg);
  const fresh = await store.get(project.id);
  if (fresh && fresh.sync?.codeSha !== project.sync?.codeSha && !project.sync?.dirty) await loadProject(fresh);
  if (project.sync?.dirty || !project.sync?.path) {
    await pushProject(cfg, project);
    await store.put(project);
  }
  return `Synced · ${r.added} new, ${r.updated} updated${r.conflicts ? `, ${r.conflicts} kept as copies` : ""}`;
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
  painter = null;
  tl = null;
  playT = 0;
  for (const [k, b] of Object.entries(trackBtns)) b.classList.toggle("on", k === (p.track ?? "plot"));
  transport.style.display = p.track === "animate" ? "" : "none";
  renderInspector();
  statusEl.textContent = `Saved · ${navigator.onLine ? "online" : "offline"}`;
  resizeCanvas();
  fit();
  await run();
  renderInspector();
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
  if (getConfig() && navigator.onLine) syncNow().then((m) => (statusEl.textContent = m)).catch(() => (statusEl.textContent = "Saved · sync failed"));
  window.addEventListener("online", () => { statusEl.textContent = "Saved · online"; schedulePush(); });
  window.addEventListener("offline", () => (statusEl.textContent = "Saved · offline"));
  if ("serviceWorker" in navigator && import.meta.env.PROD) navigator.serviceWorker.register("./sw.js").catch(() => {});
})();

