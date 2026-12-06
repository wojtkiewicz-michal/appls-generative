import "./styles.css";
import type { EditorView } from "@codemirror/view";
import { createEditor, setCode } from "./editor";
import { DEFAULT_ANIM, FORMATS, type AnimSettings, type LayerData, type ParamDef, type PrintSettings, type Project, type SketchResult, type Track } from "./model";
import { EMPTY_PRINT, drawPrint, plotLayers } from "./brushes/render";
import { renderPrintPanel } from "./ui/printPanel";
import { renderAnimPanel } from "./ui/animPanel";
import { Painter } from "./anim/painter";
import { buildTimeline, type Timeline } from "./anim/timeline";
import { drawMotionFrame, motionScore, motionView } from "./anim/motion";
import type { AssetPayload } from "./assets";
import { renderScore } from "./audio/score";
import { getConfig, pendingCount, queueDelete, syncAll, type SyncReport } from "./sync";
import { saveAllToDisk } from "./export/backup";
import { addFiles, guideBitmap, kindOf, payloadFor } from "./assets";
import { assetStore } from "./store";
import type { AssetRec } from "./model";
import { Runner } from "./runtime/runner";
import { store, requestPersistence } from "./store";
import { cleanName, ensureTag, newProject, tagOf } from "./project";
import { drawSheet, type Bbox, type View } from "./render/draw";
import { DEFAULT_PLOT, estimatePlot, fmtDuration, type PlotSettings } from "./plot";
import { openExport } from "./ui/exportSheet";
import { openNewProject, openSync } from "./ui/projectsSheet";
import { renderGallery } from "./ui/projectsView";
import { outdatedTemplate, updateFromTemplate } from "./templateUpdate";
import { apply as applyVariation, differs, migratePresets, nextName, renameProject, snapshot, updateFrom } from "./variations";
import { h, clear, overlay } from "./ui/dom";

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

const modeBtns = {
  gallery: h("button", { onclick: () => setMode("gallery") }, "Projects"),
  studio: h("button", { onclick: () => setMode("studio") }, "Studio"),
};
const modeSeg = h("div", { class: "seg", role: "group", "aria-label": "View" }, [modeBtns.gallery, modeBtns.studio]);
const nameInput = h("input", { class: "pname", "aria-label": "Project name", spellcheck: "false", autocomplete: "off" }) as HTMLInputElement;
const varLabel = h("span", { class: "varlabel muted" }, "");
const tagLabel = h("span", { class: "ptag mono muted", title: "Created" }, "");
const newBtn = h("button", { class: "btn primary" }, "New project");
const syncCount = h("span", { class: "badge" }, "");
const syncBtn = h("button", { class: "btn", title: "Sync with GitHub" }, ["Sync", syncCount]);
const diskBtn = h("button", { class: "btn", title: "Save every project's code, settings, variations and assets to a folder" }, "Save all to disk");
const tplCount = h("span", { class: "badge" }, "");
const tplBtn = h("button", { class: "btn", title: "Bring projects made from an artwork template up to its latest code" }, ["Update from templates", tplCount]);
const toast = h("div", { class: "toast", role: "status", "aria-live": "polite" });
const codeToggle = h("button", { class: "btn small codeToggle" }, "Code");
const statusEl = h("span", { class: "muted hide-sm statusmsg", style: "font-size:12px" }, "");
const exportBtn = h("button", { class: "btn primary" }, "Export");
const trackBtns: Record<Track, HTMLElement> = {
  plot: h("button", { onclick: () => setTrack("plot") }, "Plot"),
  print: h("button", { onclick: () => setTrack("print") }, "Print"),
  animate: h("button", { onclick: () => setTrack("animate") }, "Animate"),
};
const track = h("div", { class: "seg", role: "group", "aria-label": "Output track" }, Object.values(trackBtns));
const studioOnly = [tagLabel, nameInput, varLabel, codeToggle, track, exportBtn];
const galleryOnly = [tplBtn, diskBtn, newBtn];
const header = h("header", { class: "top" }, [
  h("span", { class: "brand" }, "APPLS"),
  h("span", { class: "divider" }),
  modeSeg,
  tagLabel,
  nameInput,
  varLabel,
  codeToggle,
  h("span", { class: "spacer" }),
  track,
  h("span", { class: "spacer" }),
  statusEl,
  exportBtn,
  tplBtn,
  diskBtn,
  syncBtn,
  newBtn,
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
const varsSec = h("section", { class: "vars" });
const layersSec = h("section");
const plotSec = h("section");
const printSec = h("section");
const animSec = h("section");
const inspector = h("aside", { class: "inspector", "aria-label": "Inspector" }, [paramsSec, seedSec, varsSec, layersSec, plotSec]);

const workEl = h("main", { class: "work" }, [codePanel, stage, inspector]);
const galleryEl = h("main", { class: "gallery", "aria-label": "Projects" });
app.append(header, workEl, galleryEl, toast);

codeToggle.onclick = () => codePanel.classList.toggle("open");
exportBtn.onclick = () => {
  if (!lastGood) return;
  const v = activeVar();
  openExport({ project, result: lastGood, variant: v && !differs(project, v) ? v.name : undefined, onVersion: () => scheduleSave(), frame: exportFrame });
};

// ------------------------------------------------------------------ projects gallery and studio
let needsFit = false;
let mode: "gallery" | "studio" = localStorage.getItem("appls.mode") === "gallery" ? "gallery" : "studio";
function setMode(m: "gallery" | "studio") {
  if (m === "gallery" && playing) pause();
  mode = m;
  localStorage.setItem("appls.mode", m);
  modeBtns.gallery.classList.toggle("on", m === "gallery");
  modeBtns.studio.classList.toggle("on", m === "studio");
  for (const e of studioOnly) e.style.display = m === "studio" ? "" : "none";
  for (const e of galleryOnly) e.style.display = m === "gallery" ? "" : "none";
  workEl.style.display = m === "studio" ? "" : "none";
  galleryEl.style.display = m === "gallery" ? "" : "none";
  if (m === "gallery") { showGallery(); refreshTemplateCount(); }
  else { resizeCanvas(); if (needsFit) { needsFit = false; fit(); } requestDraw(); }
}
async function showGallery() {
  // make sure the open project's latest thumbnail and name are in the gallery
  if (project && savePending) await saveNow();
  await renderGallery(galleryEl, {
    currentId: () => project.id,
    open: async (p, variationId) => {
      if (p.id !== project.id) await loadProject((await store.get(p.id)) ?? p);
      if (variationId) await chooseVariation(variationId);
      setMode("studio");
    },
    remove: async (p) => {
      if (p.sync?.path) queueDelete([p.sync.path]);
      await store.remove(p.id);
      for (const a of await assetStore.list(p.id)) await assetStore.remove(a.key);
      refreshPending(0);
    },
    settings: () => openSyncSettings(),
    changed: (p) => {
      if (p && p.id === project.id) { project.name = p.name; nameInput.value = p.name; sizeName(); }
      refreshPending(0);
    },
  });
}
newBtn.onclick = () => openNewProject({ create: async (p) => { await store.put(p); await loadProject(p); setMode("studio"); } });
function openSyncSettings() {
  openSync({ sync: syncNow, done: () => { refreshPending(0); if (mode === "gallery") showGallery(); } });
}
syncBtn.onclick = () => (getConfig() ? syncClick() : openSyncSettings());
diskBtn.onclick = async () => {
  if (savePending) await saveNow();
  diskBtn.setAttribute("disabled", "");
  try { flash(await saveAllToDisk()); }
  catch (e) { flash(`Could not save: ${(e as Error).message}`); }
  finally { diskBtn.removeAttribute("disabled"); }
};
async function refreshTemplateCount() {
  const list = (await store.list()).filter((p) => outdatedTemplate(p));
  tplCount.textContent = list.length ? String(list.length) : "";
  tplBtn.style.display = mode === "gallery" && list.length ? "" : "none";
  return list;
}
tplBtn.onclick = async () => {
  if (savePending) await saveNow();
  const list = await refreshTemplateCount();
  if (!list.length) return flash("All template projects are up to date.");
  const names = list.map((p) => `• ${p.tag ? p.tag + " " : ""}${p.name} (${outdatedTemplate(p)})`).join("\n");
  const ok = confirm(`Update ${list.length} project${list.length > 1 ? "s" : ""} to the latest template code?\n\n${names}\n\nParameter values, seed, pens and settings stay. Each project's current state is kept as a variation "Before template update".`);
  if (!ok) return;
  let n = 0;
  for (const p of list) {
    const fresh = (await store.get(p.id)) ?? p;
    if (!updateFromTemplate(fresh)) continue;
    await store.put(fresh);
    n++;
    if (project && fresh.id === project.id) await loadProject(fresh, true);
  }
  await refreshTemplateCount();
  refreshPending(0);
  if (mode === "gallery") showGallery();
  flash(`Updated ${n} project${n === 1 ? "" : "s"} to the latest template code. Old states are kept as variations.`);
};
let toastTimer = 0;
function flash(msg: string, ms = 7000) {
  toast.textContent = msg;
  toast.classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove("on"), ms);
}

function sizeName() { nameInput.style.width = `${Math.min(28, Math.max(6, nameInput.value.length + 1))}ch`; }
nameInput.oninput = sizeName;
nameInput.onkeydown = (e: KeyboardEvent) => {
  if (e.key === "Enter") nameInput.blur();
  if (e.key === "Escape") { nameInput.value = project.name; nameInput.blur(); }
};
nameInput.onchange = () => {
  if (!cleanName(nameInput.value)) { nameInput.value = project.name; sizeName(); return; }
  renameProject(project, cleanName(nameInput.value));
  nameInput.value = project.name;
  sizeName();
  scheduleSave();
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
  drawGuides(ctx, v);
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

// Motion mode: a second sketch worker runs the code at s.time for each frame, so editing never waits on it
let motionRunner: Runner | null = null;
let exportRunner: Runner | null = null; // its own worker, so an export never competes with the preview
let assetItems: AssetPayload[] = [];
let mLayers: LayerData[] | null = null;
let mView: View | null = null;
let mBusy = false;
let mWant = -1;
let mShown = -1;
let mMs = 0;
let mError = "";
function newMotionRunner(): Runner {
  const r = new Runner();
  if (assetItems.length) r.setAssets(assetItems);
  return r;
}
/** Run the sketch at time t (seconds) and return its layers (preview). */
function motionFrame(t: number): Promise<LayerData[]> {
  motionRunner ??= newMotionRunner();
  return runAt(motionRunner, t);
}
/** The same for the video export, on its own worker. */
function exportFrame(t: number): Promise<LayerData[]> {
  exportRunner ??= newMotionRunner();
  return runAt(exportRunner, t);
}
async function runAt(rn: Runner, t: number): Promise<LayerData[]> {
  const r = await rn.run({ code: project.code, values: project.params, seed: project.seed, sheet: project.sheet, styles: project.styles, time: t, motion: true });
  if (!r.ok) throw new Error(r.error ?? "The sketch failed in Motion mode.");
  return r.layers;
}
function requestMotionFrame(t: number) {
  mWant = t;
  if (mBusy) return;
  mBusy = true;
  const t0 = performance.now();
  motionFrame(t)
    .then((layers) => {
      mLayers = layers;
      mError = "";
      mView ??= motionView(AW, AH, project.sheet, animSettings(), layers);
      drawMotionFrame(animCanvas.getContext("2d")!, AW, AH, project.sheet, layers, animSettings(), project.print, mView);
      mShown = t;
      mMs = performance.now() - t0;
    })
    .catch((e: Error) => { if (e.message !== "superseded") { mError = e.message; mShown = t; } })
    .finally(() => {
      mBusy = false;
      requestDraw();
      if (mWant !== mShown && !playing) requestMotionFrame(mWant);
    });
}
function resetMotion() {
  mLayers = null;
  mView = null;
  mShown = -1;
  mError = "";
}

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
    if ((!tl && !a.motion) || !a.sound || project.track !== "animate" || playing) return;
    const key = scoreKey(a);
    if (key === audioKey && audioBuf) return;
    audioBuf = await renderScore(composeInput(a));
    audioKey = key;
  }, 700);
}
function composeInput(a: AnimSettings) {
  if (a.motion || !tl) return motionScore(a);
  return { theme: a.theme, length: tl.length, hold: tl.hold, convergence: tl.convergence, seed: a.musicSeed, pace: a.pace, coupling: a.coupling, legibility: a.legibility, strokes: tl.strokes.map((st) => ({ t: st.start, len: st.len, layer: st.layer })) };
}
function animTotal(): number {
  const a = animSettings();
  return a.motion ? a.length : tl ? tl.length + tl.hold : 0;
}
function scoreKey(a: AnimSettings) {
  return JSON.stringify([a.motion, a.theme, a.pace, a.coupling, a.legibility, a.musicSeed, a.length, a.hold, a.order, a.reveal, a.overlap, a.orderSeed, a.seedPoints, a.angle, a.reverse, resultId]);
}
function rebuildAnim() {
  if (!lastGood) return;
  if (animSettings().motion) {
    // nothing to lay out: frames come from the sketch itself
    tl = null;
    painter = null;
    resetMotion();
    scrub.max = String(animSettings().length);
    playT = Math.min(playT, animSettings().length);
    requestMotionFrame(playT);
    requestDraw();
    prepareScore();
    return;
  }
  tl = buildTimeline(lastGood.layers, project.sheet, animSettings(), project.print);
  painter = new Painter(AW, AH, project.sheet, tl, animSettings(), lastGood.layers, project.print);
  scrub.max = String(tl.length + tl.hold);
  playT = Math.min(playT, tl.length + tl.hold);
  requestDraw();
  prepareScore();
}
function drawAnimFrame(ctx: CanvasRenderingContext2D) {
  if (animSettings().motion) {
    if (!mLayers && !mBusy && !mError) rebuildAnim();
    const k = Math.min((canvas.width * 0.94) / AW, (canvas.height * 0.94) / AH);
    if (mLayers) ctx.drawImage(animCanvas, (canvas.width - AW * k) / 2, (canvas.height - AH * k) / 2, AW * k, AH * k);
    const total = animTotal();
    timeLabel.textContent = `${playT.toFixed(1)} / ${total.toFixed(1)} s`;
    if (!playing || document.activeElement !== scrub) scrub.value = String(playT);
    const strokes = mLayers ? mLayers.reduce((n, l) => n + l.paths.length, 0) : 0;
    statusLine.replaceChildren(
      h("span", { style: "color:#ECE9E3" }, "Motion"),
      mError ? h("span", { class: "err" }, mError) : h("span", {}, mLayers ? `${strokes} strokes · frame at ${mShown.toFixed(2)} s` : "Running the sketch…"),
      h("span", {}, lastGood?.usesTime ? `${Math.round(mMs)} ms per frame${playing && mMs > 34 ? " · preview drops frames, the export renders every one" : ""}` : "The sketch does not use s.time"),
      h("span", { class: "spacer" }),
      h("span", {}, "Preview 540 × 960"),
    );
    return;
  }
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
  const a = animSettings();
  if (!a.motion && !tl) rebuildAnim();
  if (!a.motion && !tl) return;
  const total = animTotal();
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
      audioBuf = await renderScore(composeInput(a));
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
    if (!playing || (!tl && !a.motion)) return;
    const now = a.sound && audioCtx ? audioCtx.currentTime : performance.now() / 1000;
    playT = now - clockBase;
    if (playT >= total) {
      playT = total;
      pause();
    }
    // Motion: ask for the frame at the current time whenever the last one is done (slow sketches drop frames)
    if (a.motion && !mBusy) requestMotionFrame(playT);
    drawPreview();
    if (playing) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
playBtn.onclick = () => (playing ? pause() : play());
scrub.oninput = () => {
  if (playing) pause();
  playT = parseFloat(scrub.value);
  if (animSettings().motion) requestMotionFrame(playT);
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
  if (t === "plot") inspector.replaceChildren(paramsSec, seedSec, varsSec, layersSec, assetsSec, plotSec);
  else if (t === "print") {
    renderPrint();
    inspector.replaceChildren(printSec, paramsSec, seedSec, varsSec, assetsSec);
  } else {
    renderAnimPanel(animSec, animSettings(), (rebuild) => {
      if (playing) pause();
      if (rebuild) rebuildAnim();
      else prepareScore();
      scheduleSave();
    }, { usesTime: lastGood?.usesTime });
    inspector.replaceChildren(animSec, paramsSec, seedSec, varsSec, assetsSec);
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
    const timeChanged = !!r.usesTime !== !!lastGood?.usesTime;
    lastGood = r;
    resultId++;
    if (timeChanged && project.track === "animate") renderInspector();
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
    } else if (d.kind === "asset") {
      const sel = h("select", { class: "field", "aria-label": d.name, style: "width:100%" }) as HTMLSelectElement;
      const opts: [string, string][] = [["", "First matching asset"], ...assetRecs.map((a) => [a.name, a.name] as [string, string])];
      if (cur && !assetRecs.some((a) => a.name === cur)) opts.push([cur as string, `${cur} (missing)`]);
      for (const [v, t] of opts) {
        const o = h("option", { value: v }, t) as HTMLOptionElement;
        if (v === cur) o.selected = true;
        sel.append(o);
      }
      sel.onchange = () => { project.params[d.name] = sel.value; run(); scheduleSave(); };
      paramsSec.append(h("label", { class: "param" }, [h("span", {}, d.name), sel]));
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
    run();
    scheduleSave();
  };
  clear(seedSec).append(
    h("span", { class: "label" }, "Seed"),
    h("div", { style: "display:flex;gap:8px" }, [h("div", { style: "flex:1" }, [input]), rnd]),
  );
}

// ---------------- variations
function activeVar() {
  return project.variations?.find((v) => v.id === project.activeVariation);
}
let varsSig = "";
function renderVariations(force = false) {
  const act = activeVar();
  const modified = act ? differs(project, act) : false;
  varLabel.textContent = act ? `/ ${act.name}${modified ? " *" : ""}` : "";
  const sig = JSON.stringify([project.id, project.activeVariation, modified, (project.variations ?? []).map((v) => [v.id, v.name, v.updated])]);
  if (!force && sig === varsSig) return;
  varsSig = sig;
  const list = project.variations ?? [];
  clear(varsSec).append(h("div", { class: "head" }, [h("span", { class: "label" }, "Variations"), h("span", { class: "muted", style: "font-size:12px" }, list.length ? String(list.length) : "")]));
  if (!list.length) varsSec.append(h("span", { class: "muted", style: "font-size:12px" }, "Save the current code, seed, parameters, pens and print and animation settings as a variation. Switch between them here; they stay inside this project."));
  else {
    const grid = h("div", { class: "vgrid" });
    for (const v of list) {
      const b = h("button", { class: "vcard" + (v.id === project.activeVariation ? " on" : ""), title: v.name }, [
        v.thumb ? h("img", { src: v.thumb, alt: "", style: `aspect-ratio:${project.sheet.w} / ${project.sheet.h}` }) : h("div", { class: "ph", style: `aspect-ratio:${project.sheet.w} / ${project.sheet.h}` }),
        h("span", {}, v.name + (v.id === project.activeVariation && modified ? " *" : "")),
      ]);
      b.onclick = () => chooseVariation(v.id);
      grid.append(b);
    }
    varsSec.append(grid);
  }
  if (act) {
    const upd = h("button", { class: "btn small" }, "Update");
    (upd as HTMLButtonElement).disabled = !modified;
    upd.title = "Save the current state into this variation";
    upd.onclick = () => { updateFrom(act, project, makeThumb()); scheduleSave(); renderVariations(true); };
    const ren = h("button", { class: "btn small" }, "Rename");
    ren.onclick = () => {
      const n = prompt("Variation name", act.name);
      if (!n?.trim()) return;
      act.name = n.trim();
      act.updated = Date.now();
      scheduleSave();
      renderVariations(true);
    };
    const del = h("button", { class: "btn small" }, "Delete");
    del.onclick = () => {
      if (!confirm(`Delete variation “${act.name}”? The current drawing stays as it is.`)) return;
      project.variations = list.filter((v) => v !== act);
      project.activeVariation = undefined;
      scheduleSave();
      renderVariations(true);
    };
    varsSec.append(h("div", { class: "vacts" }, [h("span", { class: "muted", style: "font-size:12px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" }, modified ? "Changed since saved" : act.name), upd, ren, del]));
  }
  const save = h("button", { class: "btn", style: "border-style:dashed;color:#A29E96" }, act && modified ? "Save as new variation" : "Save current as variation");
  save.onclick = () => {
    const v = snapshot(project, nextName(project), makeThumb());
    project.variations = [...list, v];
    project.activeVariation = v.id;
    scheduleSave();
    renderVariations(true);
  };
  varsSec.append(save);
}

/** Switch to a variation. If it was saved with different code, ask whether to bring that code back. */
async function chooseVariation(id: string) {
  const v = project.variations?.find((x) => x.id === id);
  if (!v) return;
  const go = async (withCode: boolean) => {
    if (playing) pause();
    applyVariation(project, v, withCode);
    await loadProject(project, true);
    if (!v.thumb && withCode) { v.thumb = makeThumb(); }
    scheduleSave();
  };
  if (v.code === project.code) return go(true);
  const body = h("div", { class: "body" }, [
    h("p", { style: "margin:0;max-width:440px" }, `“${v.name}” was saved with different code from the current sketch.`),
    h("p", { class: "muted", style: "margin:0;max-width:440px;font-size:12px" }, "Use its code to get it back exactly as it was, or keep the current code and apply only its seed, parameters, pens and settings."),
  ]);
  const keep = h("button", { class: "btn" }, "Keep current code");
  const use = h("button", { class: "btn primary" }, "Use its code");
  const { close } = overlay("Different code", body, h("div", { class: "foot" }, [h("span", { class: "spacer" }), keep, use]));
  keep.onclick = () => { close(); go(false); };
  use.onclick = () => { close(); go(true); };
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
  renderVariations();
  clearTimeout(saveTimer);
  savePending = true;
  saveTimer = window.setTimeout(saveNow, 700);
}
let savePending = false;
async function saveNow() {
  clearTimeout(saveTimer);
  savePending = false;
  project.updated = Date.now();
  project.thumb = makeThumb();
  await store.put(project);
  statusEl.textContent = "Saved";
  refreshPending();
}

// ------------------------------------------------------------------ sync with GitHub (only when asked)
let syncing = false;
let lastSyncAt = Number(localStorage.getItem("appls.lastSync") || 0);
const fmtWhen = (t: number) => {
  const d = new Date(t), now = new Date();
  const hm = d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  return d.toDateString() === now.toDateString() ? hm : `${d.toLocaleDateString("en-GB", { day: "numeric", month: "short" })} ${hm}`;
};
let pendingTimer = 0;
/** Count of projects with changes not on GitHub yet, shown on the Sync button. */
function refreshPending(delay = 1000) {
  clearTimeout(pendingTimer);
  pendingTimer = window.setTimeout(async () => {
    if (!getConfig()) { syncCount.textContent = ""; syncBtn.title = "Set up GitHub sync"; return; }
    const n = await pendingCount();
    syncCount.textContent = n ? String(n) : "";
    syncBtn.title = `${n ? `${n} project${n > 1 ? "s" : ""} with changes to send` : "Everything sent"} · ${lastSyncAt ? `last synced ${fmtWhen(lastSyncAt)}` : "not synced yet"}`;
  }, delay);
}
function describe(r: SyncReport): string {
  const parts = [
    r.sent && `sent ${r.sent}`,
    r.received && `updated ${r.received}`,
    r.added && `${r.added} new`,
    r.removed && `${r.removed} removed`,
    r.deletedRemote && `${r.deletedRemote} deleted on GitHub`,
    ...Object.entries(r.newVariations).map(([n, k]) => `${n}: ${k} new variation${k > 1 ? "s" : ""}`),
  ].filter(Boolean);
  let m = `Synced ${fmtWhen(lastSyncAt)}${parts.length ? " · " + parts.join(" · ") : " · nothing new"}`;
  if (r.kept.length) m += `. Changed on both devices, both kept: ${r.kept.join("; ")}`;
  return m;
}
export async function syncNow(): Promise<string> {
  const cfg = getConfig();
  if (!cfg) return "GitHub sync is not set up";
  if (!navigator.onLine) return "Offline: connect to sync";
  if (syncing) return "Already syncing";
  syncing = true;
  syncBtn.setAttribute("disabled", "");
  statusEl.textContent = "Syncing…";
  try {
    if (playing) pause();
    if (savePending) await saveNow();
    const r = await syncAll(cfg);
    lastSyncAt = Date.now();
    localStorage.setItem("appls.lastSync", String(lastSyncAt));
    const fresh = await store.get(project.id);
    if (!fresh) {
      // the open project was deleted on the other device
      const rest = (await store.list()).sort((a, b) => b.updated - a.updated);
      await loadProject(rest[0] ?? (await starter()));
    } else if (r.changedIds.includes(project.id)) await loadProject(fresh, true);
    else project.sync = fresh.sync;
    if (mode === "gallery") await showGallery();
    statusEl.textContent = `Synced ${fmtWhen(lastSyncAt)}`;
    return describe(r);
  } catch (e) {
    statusEl.textContent = "Sync failed";
    throw e;
  } finally {
    syncing = false;
    syncBtn.removeAttribute("disabled");
    refreshPending(0);
  }
}
async function syncClick() {
  try { flash(await syncNow(), 9000); }
  catch (e) { flash(`Sync failed: ${(e as Error).message}`, 12000); console.warn(e); }
}
async function starter(): Promise<Project> {
  const [w, hh] = FORMATS.A1;
  const p = newProject("Flow Fields 01", { w, h: hh, margin: 40, paper: "#F2EEE6" }, "A1", "Flow field");
  p.seed = 1184;
  await store.put(p);
  return p;
}

function makeThumb(): string | undefined {
  if (!lastGood) return project.thumb;
  const s = project.sheet;
  const k = 480 / Math.max(s.w, s.h);
  const c = document.createElement("canvas");
  c.width = Math.round(s.w * k);
  c.height = Math.round(s.h * k);
  drawSheet(c.getContext("2d")!, s, lastGood.layers, { scale: k, ox: 0, oy: 0 }, { minWidthPx: 0.5 });
  return c.toDataURL("image/jpeg", 0.78);
}

async function loadProject(p: Project, keepView = false) {
  const migrated = migratePresets(p);
  const tagged = ensureTag(p);
  if (migrated || tagged) await store.put(p);
  project = p;
  localStorage.setItem("appls.current", p.id);
  lastGood = null;
  result = null;
  paramSig = "";
  nameInput.value = p.name;
  tagLabel.textContent = tagOf(p);
  sizeName();
  const fmt = p.format && p.format !== "Custom" ? `${p.format} · ` : "";
  sheetLabel.textContent = `${fmt}${p.sheet.w} × ${p.sheet.h} mm · margin ${p.sheet.margin} mm`;
  if (editor) setCode(editor, p.code);
  else editor = createEditor(editorHost, p.code, (code) => { project.code = code; debouncedRun(); scheduleSave(); });
  renderParams();
  renderSeed();
  renderVariations(true);
  renderLayers();
  renderPlotSettings();
  painter = null;
  tl = null;
  resetMotion();
  playT = 0;
  for (const [k, b] of Object.entries(trackBtns)) b.classList.toggle("on", k === (p.track ?? "plot"));
  transport.style.display = p.track === "animate" ? "" : "none";
  renderInspector();
  statusEl.textContent = `Saved · ${navigator.onLine ? "online" : "offline"}`;
  resizeCanvas();
  // the studio may be hidden behind the gallery: fit once it is visible
  if (!keepView) { if (workEl.style.display === "none") needsFit = true; else fit(); }
  await loadAssets();
  await run();
  renderInspector();
}

let runTimer = 0;
function debouncedRun() {
  clearTimeout(runTimer);
  runTimer = window.setTimeout(run, 250);
}

// ------------------------------------------------------------------ assets: images, SVG drawings, data
const assetsSec = h("section");
let assetRecs: AssetRec[] = [];
const guide = { on: false, opacity: 0.35, ...JSON.parse(localStorage.getItem("appls.guide") || "{}") };
const guideBmps = new Map<string, ImageBitmap | null>();
const fileInput = h("input", { type: "file", multiple: "", accept: "image/*,.heic,.heif,.svg,.csv,.tsv,.json,.txt", style: "display:none" }) as HTMLInputElement;
document.body.append(fileInput);
fileInput.onchange = async () => {
  if (fileInput.files?.length) await importFiles([...fileInput.files]);
  fileInput.value = "";
};

async function importFiles(files: File[]) {
  const { added, errors } = await addFiles(project.id, files, assetRecs.map((a) => a.name));
  if (errors.length) alert(errors.join("\n"));
  if (added.length) {
    project.updated = Date.now();
    await loadAssets();
    renderParams();
    await run();
    scheduleSave();
  }
}

async function loadAssets() {
  assetRecs = await assetStore.list(project.id);
  renderAssets();
  const res = project.assetRes ?? 4096;
  statusEl.textContent = assetRecs.length ? "Preparing assets…" : statusEl.textContent;
  const items = [];
  for (const r of assetRecs) {
    try {
      const p = await payloadFor(r, res);
      if (p) items.push(p);
    } catch (e) {
      consoleEl.append(h("div", { class: "err" }, `${r.name}: ${(e as Error).message}`));
    }
  }
  runner.setAssets(items);
  assetItems = items;
  motionRunner?.setAssets(items);
  exportRunner?.setAssets(items);
  if (assetRecs.length) statusEl.textContent = `Saved · ${navigator.onLine ? "online" : "offline"}`;
}

function renderAssets() {
  const add = h("button", { class: "btn small" }, "Add");
  add.onclick = () => fileInput.click();
  clear(assetsSec).append(h("div", { class: "head" }, [h("span", { class: "label" }, "Assets"), add]));
  if (!assetRecs.length) assetsSec.append(h("span", { class: "muted", style: "font-size:12px" }, "Images, SVG drawings, CSV or JSON for this project. Drop files here on a PC."));
  for (const a of assetRecs) {
    const kind = kindOf(a.name, a.mime);
    const thumb = kind === "data" ? h("span", { class: "athumb mono" }, a.name.split(".").pop()!.toUpperCase()) : h("img", { class: "athumb", alt: "", src: URL.createObjectURL(a.blob) });
    const kb = a.size > 1e6 ? `${(a.size / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(a.size / 1024))} KB`;
    const info = kind === "image" && a.w ? `${a.w} × ${a.h} px · ${kb}` : kb;
    const ren = h("button", { class: "btn small" }, "Rename");
    ren.onclick = async () => {
      const n = prompt("New name (update the name in your code too)", a.name)?.trim();
      if (!n || n === a.name || assetRecs.some((x) => x.name === n)) return;
      await assetStore.remove(a.key);
      await assetStore.put({ ...a, name: n, key: `${project.id}/${n}`, updated: Date.now(), sha: undefined });
      await loadAssets();
      renderParams();
      await run();
      scheduleSave();
    };
    const del = h("button", { class: "btn small" }, "Delete");
    del.onclick = async () => {
      if (!confirm(`Delete ${a.name} from this project?`)) return;
      await assetStore.remove(a.key);
      await loadAssets();
      renderParams();
      await run();
      scheduleSave();
    };
    assetsSec.append(h("div", { class: "asset" }, [thumb, h("div", { style: "flex:1;min-width:0" }, [h("div", { class: "aname" }, a.name), h("div", { class: "mono muted" }, info)]), ren, del]));
  }
  const resSel = h("select", { class: "field", "aria-label": "Sampling resolution" }) as HTMLSelectElement;
  for (const r of [1024, 2048, 4096]) {
    const o = h("option", { value: String(r) }, `${r} px`) as HTMLOptionElement;
    if (r === (project.assetRes ?? 4096)) o.selected = true;
    resSel.append(o);
  }
  resSel.onchange = async () => {
    project.assetRes = +resSel.value;
    await loadAssets();
    await run();
    scheduleSave();
  };
  const gcb = h("input", { type: "checkbox" }) as HTMLInputElement;
  gcb.checked = guide.on;
  gcb.onchange = () => { guide.on = gcb.checked; localStorage.setItem("appls.guide", JSON.stringify(guide)); requestDraw(); };
  const gop = h("input", { type: "range", min: "0.05", max: "1", step: "0.05", value: String(guide.opacity), "aria-label": "Guide opacity", style: "width:90px" }) as HTMLInputElement;
  gop.oninput = () => { guide.opacity = +gop.value; localStorage.setItem("appls.guide", JSON.stringify(guide)); requestDraw(); };
  if (assetRecs.some((a) => kindOf(a.name, a.mime) === "image")) {
    assetsSec.append(
      h("div", { style: "display:flex;gap:10px;align-items:center" }, [h("span", { class: "muted", style: "flex:1" }, "Image sampling"), resSel]),
      h("div", { style: "display:flex;gap:10px;align-items:center" }, [h("label", { class: "toggle", style: "flex:1" }, [gcb, h("span", {}, "Show image under drawing")]), gop]),
    );
  }
}

function drawGuides(ctx: CanvasRenderingContext2D, v: View) {
  if (!guide.on || !lastGood?.guides?.length) return;
  for (const g of lastGood.guides) {
    const rec = assetRecs.find((a) => a.name === g.name);
    if (!rec) continue;
    const key = rec.key + rec.updated;
    if (!guideBmps.has(key)) {
      guideBmps.set(key, null);
      guideBitmap(rec).then((b) => { guideBmps.set(key, b); requestDraw(); });
      continue;
    }
    const b = guideBmps.get(key);
    if (!b) continue;
    ctx.save();
    ctx.globalAlpha = guide.opacity;
    ctx.globalCompositeOperation = "multiply";
    ctx.beginPath();
    ctx.rect(v.ox, v.oy, project.sheet.w * v.scale, project.sheet.h * v.scale);
    ctx.clip();
    ctx.drawImage(b, v.ox + g.x * v.scale, v.oy + g.y * v.scale, g.w * v.scale, g.h * v.scale);
    ctx.restore();
  }
}

// drag and drop on PC
window.addEventListener("dragover", (e) => { e.preventDefault(); });
window.addEventListener("drop", (e) => {
  e.preventDefault();
  const files = [...(e.dataTransfer?.files ?? [])];
  if (files.length && project) importFiles(files);
});

// ------------------------------------------------------------------ boot
(async () => {
  requestPersistence();
  let all = (await store.list()).sort((a, b) => b.updated - a.updated);
  // a new device with sync set up: fetch the projects instead of creating a starter project
  const cfg0 = getConfig();
  if (!all.length && cfg0 && navigator.onLine) {
    try { await syncAll(cfg0); lastSyncAt = Date.now(); localStorage.setItem("appls.lastSync", String(lastSyncAt)); all = (await store.list()).sort((a, b) => b.updated - a.updated); } catch (e) { console.warn(e); }
  }
  const p = all.find((q) => q.id === localStorage.getItem("appls.current")) ?? all[0] ?? (await starter());
  await loadProject(p);
  setMode(mode);
  refreshPending(0);
  window.addEventListener("offline", () => (statusEl.textContent = "Saved · offline"));
  if ("serviceWorker" in navigator && import.meta.env.PROD) navigator.serviceWorker.register("./sw.js").catch(() => {});
})();

