import { DEFAULT_ANIM, EMPTY, type Project, type SketchResult } from "./exportTypes";
import { slug } from "../store";
import { layerSvg } from "../export/svg";
import { rasterSize, renderRaster } from "../export/raster";
import { renderVideo, videoSupported } from "../export/video";
import { canUseFolder, chooseFolder, deliver, ensureFolderPermission, fmtBytes, loadFolder, openOutput, type Saved } from "../export/save";
import { plotLayers, drawPrint } from "../brushes/render";
import { optimise } from "../plotopt";
import { buildTimeline } from "../anim/timeline";
import { renderScore } from "../audio/score";
import { motionScore } from "../anim/motion";
import { projectFolder } from "../project";
import type { LayerData } from "../model";
import { wavBytes } from "../export/wav";
import { chips, clear, h, overlay } from "./dom";

type FileKey = "svg" | "svgPens" | "master" | "preview" | "video" | "wav";
interface Opts {
  files: Record<FileKey, boolean>;
  optimise: boolean;
  look: "Brushes" | "Pens";
  masterFormat: "JPEG" | "PNG";
  dpi: "150" | "200" | "300" | "400";
  previewEdge: "3000 px" | "2048 px" | "1080 px";
  videoSize: "1080 × 1920" | "1080 × 1350" | "2160 × 3840";
}
const DEFAULTS: Opts = {
  files: { svg: true, svgPens: false, master: true, preview: true, video: false, wav: false },
  optimise: true, look: "Brushes", masterFormat: "JPEG", dpi: "300", previewEdge: "3000 px", videoSize: "1080 × 1920",
};

export function openExport(o: { project: Project; result: SketchResult; variant?: string; onVersion: () => void; frame?: (t: number) => Promise<LayerData[]> }) {
  const stored = JSON.parse(localStorage.getItem("appls.export2") || "{}");
  const opts: Opts = { ...DEFAULTS, ...stored, files: { ...DEFAULTS.files, ...(stored.files ?? {}) } };
  const persist = () => localStorage.setItem("appls.export2", JSON.stringify(opts));
  const p = o.project;
  const print = p.print ?? EMPTY;
  const anim = { ...DEFAULT_ANIM, ...(p.anim ?? {}) };
  const motion = anim.motion && !!o.frame;
  const seconds = motion ? anim.length : anim.length + anim.hold;
  const body = h("div", { class: "body" });
  const go = h("button", { class: "btn primary" }, "Export");
  const cancel = h("button", { class: "btn", style: "display:none" }, "Cancel");
  const foot = h("div", { class: "foot" }, [h("span", { class: "muted", style: "font-size:12px;flex:1" }, "Only ticked files are made."), cancel, go]);
  overlay("Export", body, foot);

  // ---------------- destination
  const dest = h("section", { style: "display:flex;flex-direction:column;gap:8px" });
  let folderName: string | null = null;
  let useFolder = false;
  const drawDest = () => {
    clear(dest).append(h("span", { class: "label" }, "Save to"));
    if (!canUseFolder()) {
      dest.append(h("span", { class: "muted", style: "font-size:12px" }, "Each file opens the share sheet when ready (Save to Files › On My iPad › APPLS_Generative)."));
      return;
    }
    const pick = h("button", { class: "btn small" }, folderName ? "Change folder" : "Choose folder");
    pick.onclick = async () => { folderName = await chooseFolder(); useFolder = !!folderName; drawDest(); };
    dest.append(h("div", { style: "display:flex;gap:10px;align-items:center" }, [h("span", { class: "mono" }, folderName ? `${folderName}/projects/…/exports` : "Downloads (no folder chosen)"), h("span", { class: "spacer" }), pick]));
  };
  loadFolder().then((n) => { folderName = n; useFolder = !!n; drawDest(); });
  drawDest();

  // ---------------- file rows: the row is a <div>, only the tick and title toggle it
  const fmt = p.format && p.format !== "Custom" ? p.format : `${p.sheet.w}x${p.sheet.h}mm`;
  const rows: (() => void)[] = [];
  const row = (key: FileKey, title: string, sub: string, extra: () => HTMLElement[], meta: () => string) => {
    const el = h("div", { class: "opt" });
    const draw = () => {
      const cb = h("input", { type: "checkbox", id: `f-${key}`, style: "margin-top:3px" }) as HTMLInputElement;
      cb.checked = opts.files[key];
      cb.onchange = () => { opts.files[key] = cb.checked; persist(); draw(); updateGo(); };
      el.className = "opt" + (opts.files[key] ? " on" : "");
      clear(el).append(
        cb,
        h("div", { style: "flex:1;min-width:0" }, [
          h("label", { for: `f-${key}`, style: "display:flex;gap:10px;cursor:pointer" }, [h("span", {}, title), h("span", { class: "meta" }, meta())]),
          h("div", { class: "muted", style: "font-size:12px" }, sub),
          opts.files[key] ? h("div", { class: "sub" }, extra()) : null,
        ]),
      );
    };
    draw();
    rows.push(draw);
    return el;
  };
  const redrawAll = () => rows.forEach((d) => d());
  const optToggle = () => {
    const cb = h("input", { type: "checkbox" }) as HTMLInputElement;
    cb.checked = opts.optimise;
    cb.onchange = () => { opts.optimise = cb.checked; persist(); redrawAll(); };
    return h("label", { class: "toggle" }, [cb, h("span", {}, "Optimise: join, de-duplicate, sort")]);
  };
  const look = () => chips(["Brushes", "Pens"], opts.look, (v) => { opts.look = v; persist(); redrawAll(); }, "Look");

  const fileRows = [
    row("svg", "Plot SVG", "All pens in one file, numbered Inkscape layers for the iDraw extension", () => [optToggle()], () => "mm"),
    row("svgPens", "Plot SVG per pen", "One file per pen, for plotting pens separately", () => [optToggle()], () => "mm"),
    row("master", "Master raster", "One file at print resolution, sRGB with profile",
      () => [look(), chips(["JPEG", "PNG"], opts.masterFormat, (v) => { opts.masterFormat = v; persist(); }, "Format"), chips(["150", "200", "300", "400"], opts.dpi, (v) => { opts.dpi = v; persist(); redrawAll(); }, "dpi"), h("span", { class: "muted" }, "dpi")],
      () => { const s = rasterSize(p.sheet, +opts.dpi); return `${s.w} × ${s.h} px`; }),
    row("preview", "Preview JPEG", "Lighter file for screens and social media",
      () => [look(), chips(["3000 px", "2048 px", "1080 px"], opts.previewEdge, (v) => { opts.previewEdge = v; persist(); redrawAll(); }, "Long edge")],
      () => `${opts.previewEdge} long edge`),
    row("video", "Video", !videoSupported() ? "Not available in this browser (no WebCodecs)"
      : motion ? (o.result.usesTime ? "Motion: the sketch runs again for every frame (s.time); length and sound from the Animate track" : "Motion is on, but this sketch does not use s.time, so every frame is the same")
      : "Order, reveal, timing and sound come from the Animate track",
      () => [chips(["1080 × 1920", "1080 × 1350", "2160 × 3840"], opts.videoSize, (v) => { opts.videoSize = v; persist(); redrawAll(); }, "Size")],
      () => `${seconds} s · ${opts.videoSize === "2160 × 3840" ? "exhibition" : opts.videoSize === "1080 × 1350" ? "feed 4:5" : "social 9:16"}`),
    row("wav", "Soundtrack only", "WAV 48 kHz 24-bit, the same music as the video", () => [], () => `${seconds} s`),
  ];
  body.append(dest, h("section", { style: "display:flex;flex-direction:column;gap:4px" }, [h("span", { class: "label", style: "margin-bottom:6px" }, "Files"), ...fileRows]));
  const results = h("section", { style: "display:flex;flex-direction:column;gap:10px" });
  body.append(results);

  const count = () => (Object.keys(opts.files) as FileKey[]).filter((k) => opts.files[k] && (k !== "video" || videoSupported())).length;
  const updateGo = () => {
    const n = count();
    go.textContent = n ? `Export ${n} file${n > 1 ? "s" : ""}` : "Nothing ticked";
    (go as HTMLButtonElement).disabled = n === 0;
  };
  updateGo();

  let ctrl: AbortController | null = null;
  cancel.onclick = () => ctrl?.abort();

  go.onclick = async () => {
    if (useFolder && !(await ensureFolderPermission())) useFolder = false;
    p.exportVersion = (p.exportVersion ?? 0) + 1;
    o.onVersion();
    const v = "v" + String(p.exportVersion).padStart(3, "0");
    const date = new Date().toISOString().slice(0, 10);
    const s = slug(p.name);
    const folder = projectFolder(p); // same folder as the code backup and GitHub
    const dirs = (kind: string) => ["projects", folder, "exports", kind];
    const base = o.variant ? `${date}_${s}_${slug(o.variant)}` : `${date}_${s}`;
    ctrl = new AbortController();
    const signal = ctrl.signal;
    (go as HTMLButtonElement).disabled = true;
    cancel.style.display = "";
    clear(results).append(h("span", { class: "label" }, `Export ${v}`));

    const brushes = opts.look === "Brushes";
    const painter = brushes
      ? (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, view: { scale: number; ox: number; oy: number }, clip: { x0: number; y0: number; x1: number; y1: number }) =>
          drawPrint(ctx, p.sheet, o.result.layers, print, view, { clip, paper: false })
      : undefined;
    const plot = () => {
      const pl = plotLayers(o.result.layers, print);
      return opts.optimise ? optimise(pl) : { layers: pl, stats: null };
    };
    type Job = { name: string; kind: string; mime: string; run: (sink: (c: Uint8Array) => void | Promise<void>, prog: (f: number, label?: string) => void) => Promise<string | void> };
    const jobs: Job[] = [];
    if (opts.files.svg) jobs.push({
      name: `${base}_${fmt}_pens_${v}.svg`, kind: "plot", mime: "image/svg+xml",
      run: async (sink) => {
        const r = plot();
        await sink(new TextEncoder().encode(layerSvg(p.sheet, r.layers, p.name)));
        return r.stats ? `${r.stats.pathsAfter} paths · pen-up ${(r.stats.travelAfter / 1000).toFixed(1)} m (was ${(r.stats.travelBefore / 1000).toFixed(1)} m)` : "";
      },
    });
    if (opts.files.svgPens) {
      plot().layers.forEach((l, i) => jobs.push({
        name: `${base}_${fmt}_pen${i + 1}-${slug(l.name)}_${v}.svg`, kind: "plot", mime: "image/svg+xml",
        run: async (sink) => { await sink(new TextEncoder().encode(layerSvg(p.sheet, [l], `${p.name} · ${l.name}`))); return `${l.paths.length} paths`; },
      }));
    }
    if (opts.files.master) {
      const ext = opts.masterFormat === "JPEG" ? "jpg" : "png";
      jobs.push({
        name: `${base}_${fmt}_${opts.dpi}dpi${brushes ? "" : "_pens"}_${v}.${ext}`, kind: "print", mime: ext === "jpg" ? "image/jpeg" : "image/png",
        run: async (sink, prog) => {
          const r = await renderRaster({ sheet: p.sheet, layers: o.result.layers, format: ext === "jpg" ? "jpeg" : "png", dpi: +opts.dpi, quality: 95, sink, onProgress: prog, signal, draw: painter });
          return `${r.w} × ${r.h} px`;
        },
      });
    }
    if (opts.files.preview) jobs.push({
      name: `${base}_${fmt}_preview_${v}.jpg`, kind: "print", mime: "image/jpeg",
      run: async (sink, prog) => {
        const r = await renderRaster({ sheet: p.sheet, layers: o.result.layers, format: "jpeg", longEdge: parseInt(opts.previewEdge), quality: 88, sink, onProgress: prog, signal, draw: painter });
        return `${r.w} × ${r.h} px`;
      },
    });
    if (opts.files.video && videoSupported()) {
      const [w, hh] = opts.videoSize === "2160 × 3840" ? [2160, 3840] : opts.videoSize === "1080 × 1350" ? [1080, 1350] : [1080, 1920];
      const tag = w === 2160 ? "9x16_2160p" : hh === 1350 ? "4x5_1080p" : "9x16_1080p";
      jobs.push({
        name: `${base}_${tag}_${v}.mp4`, kind: "video", mime: "video/mp4",
        run: async (sink, prog) => {
          const r = await renderVideo({ sheet: p.sheet, layers: o.result.layers, anim, print, width: w, height: hh, fps: 30, bitrate: w === 2160 ? 45_000_000 : 16_000_000, sink, onProgress: prog, signal, frame: motion ? o.frame : undefined });
          return `${r.video}${r.audio ? " + " + r.audio : anim.sound ? " · no sound encoder in this browser" : ""}`;
        },
      });
    }
    if (opts.files.wav) jobs.push({
      name: `${base}_soundtrack_${v}.wav`, kind: "video", mime: "audio/wav",
      run: async (sink, prog) => {
        prog(0.2, "Composing");
        if (motion) {
          const sc = motionScore(anim);
          await sink(wavBytes(await renderScore(sc)));
          return `${(sc.length + sc.hold).toFixed(1)} s`;
        }
        const tl = buildTimeline(o.result.layers, p.sheet, anim, print);
        const buf = await renderScore({ theme: anim.theme, length: tl.length, hold: tl.hold, convergence: tl.convergence, seed: anim.musicSeed, pace: anim.pace, coupling: anim.coupling, legibility: anim.legibility, strokes: tl.strokes.map((st) => ({ t: st.start, len: st.len, layer: st.layer })) });
        await sink(wavBytes(buf));
        return `${(tl.length + tl.hold).toFixed(1)} s`;
      },
    });

    for (const job of jobs) {
      const bar = h("i", { style: "width:0%" });
      const status = h("span", { class: "muted", style: "font-size:12px" }, "Waiting");
      const actions = h("div", { style: "display:flex;gap:8px;align-items:center" });
      results.append(h("div", { class: "result" }, [h("span", { class: "name" }, job.name), h("div", { class: "progress" }, [bar]), h("div", { style: "display:flex;justify-content:space-between;gap:10px;align-items:center" }, [status, actions])]));
      if (signal.aborted) { status.textContent = "Cancelled"; continue; }
      const t0 = performance.now();
      let out: Awaited<ReturnType<typeof openOutput>> | null = null;
      try {
        out = await openOutput(dirs(job.kind), job.name, job.mime, useFolder);
        const info = await job.run(out.sink, (f, label) => {
          bar.style.width = `${Math.round(f * 100)}%`;
          status.textContent = `${label ?? "Rendering"} · ${Math.round(f * 100)}%`;
        });
        const saved: Saved = await out.finish();
        bar.style.width = "100%";
        status.textContent = `${fmtBytes(saved.bytes)} · ${((performance.now() - t0) / 1000).toFixed(1)} s${info ? " · " + info : ""}`;
        if (saved.path) actions.append(h("span", { class: "mono muted" }, "Saved to folder"));
        else {
          const b = h("button", { class: "btn small primary" }, "Save");
          b.onclick = () => deliver(saved);
          actions.append(b);
        }
      } catch (e) {
        await out?.abort().catch(() => {});
        const err = e as Error;
        status.textContent = err.name === "AbortError" ? "Cancelled" : `Failed: ${err.message}`;
        if (err.name !== "AbortError") status.style.color = "#E8A598";
      }
    }
    cancel.style.display = "none";
    updateGo();
  };
}
