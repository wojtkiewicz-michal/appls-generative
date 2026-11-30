import type { Project, SketchResult } from "../model";
import { slug } from "../store";
import { layerSvg } from "../export/svg";
import { rasterSize, renderRaster } from "../export/raster";
import { renderVideo, videoSupported, type Order } from "../export/video";
import { canUseFolder, chooseFolder, deliver, ensureFolderPermission, fmtBytes, loadFolder, openOutput, type Saved } from "../export/save";
import { chips, clear, h, overlay } from "./dom";

interface Opts {
  svg: boolean;
  master: boolean;
  masterFormat: "JPEG" | "PNG";
  dpi: "150" | "200" | "300";
  preview: boolean;
  previewEdge: "3000 px" | "2048 px";
  video: boolean;
  videoSize: "1080 × 1920" | "2160 × 3840";
  videoLength: "10 s" | "20 s" | "30 s";
  videoOrder: "Multi-seed" | "Code order" | "Sweep" | "By length";
  framing: "Fit" | "Fill";
  sound: boolean;
}

const DEFAULTS: Opts = {
  svg: true, master: true, masterFormat: "JPEG", dpi: "300", preview: true, previewEdge: "3000 px",
  video: false, videoSize: "1080 × 1920", videoLength: "10 s", videoOrder: "Multi-seed", framing: "Fit", sound: true,
};

export function openExport(o: { project: Project; result: SketchResult; onVersion: () => void }) {
  const opts: Opts = { ...DEFAULTS, ...JSON.parse(localStorage.getItem("appls.export") || "{}") };
  const persist = () => localStorage.setItem("appls.export", JSON.stringify(opts));
  const p = o.project;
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
      dest.append(h("span", { class: "muted", style: "font-size:12px" }, "Each file opens the share sheet when ready (choose Save to Files › On My iPad › APPLS_Generative)."));
      return;
    }
    const pick = h("button", { class: "btn small" }, folderName ? "Change folder" : "Choose folder");
    pick.onclick = async () => { folderName = await chooseFolder(); useFolder = !!folderName; drawDest(); };
    dest.append(
      h("div", { style: "display:flex;gap:10px;align-items:center" }, [
        h("span", { class: "mono" }, folderName ? `${folderName}/projects/…/exports` : "Downloads (no folder chosen)"),
        h("span", { class: "spacer" }),
        pick,
      ]),
    );
  };
  loadFolder().then((n) => { folderName = n; useFolder = !!n; drawDest(); });
  drawDest();

  // ---------------- options
  const fmt = p.format && p.format !== "Custom" ? p.format : `${p.sheet.w}x${p.sheet.h}mm`;
  const optRow = (key: "svg" | "master" | "preview" | "video", title: string, sub: string, extra: () => HTMLElement[], meta: () => string) => {
    const row = h("label", { class: "opt" });
    const draw = () => {
      const cb = h("input", { type: "checkbox", style: "margin-top:3px" }) as HTMLInputElement;
      cb.checked = opts[key];
      cb.onchange = () => { opts[key] = cb.checked; persist(); draw(); updateGo(); };
      row.className = "opt" + (opts[key] ? " on" : "");
      clear(row).append(
        cb,
        h("div", { style: "flex:1;min-width:0" }, [
          h("div", { style: "display:flex;gap:10px" }, [h("span", {}, title), h("span", { class: "meta" }, meta())]),
          h("div", { class: "muted", style: "font-size:12px" }, sub),
          opts[key] ? h("div", { class: "sub" }, extra()) : null,
        ]),
      );
    };
    draw();
    return { row, draw };
  };

  const svgRow = optRow("svg", "Plot SVG", "All pens in one file, numbered Inkscape layers for the iDraw extension", () => [], () => "pen layers · mm");
  const masterRow = optRow(
    "master", "Master raster", "One file at print resolution, sRGB with profile",
    () => [
      chips(["JPEG", "PNG"], opts.masterFormat, (v) => { opts.masterFormat = v; persist(); masterRow.draw(); }, "Format"),
      chips(["150", "200", "300"], opts.dpi, (v) => { opts.dpi = v; persist(); masterRow.draw(); }, "dpi"),
      h("span", { class: "muted", style: "font-size:12px" }, "dpi"),
    ],
    () => { const s = rasterSize(p.sheet, +opts.dpi); return `${s.w} × ${s.h} px`; },
  );
  const previewRow = optRow(
    "preview", "Preview JPEG", "Lighter file for screens and social media",
    () => [chips(["3000 px", "2048 px"], opts.previewEdge, (v) => { opts.previewEdge = v; persist(); previewRow.draw(); }, "Long edge")],
    () => opts.previewEdge + " long edge",
  );
  const videoRow = optRow(
    "video", "Video", videoSupported() ? "The drawing appears stroke by stroke, with generated sound" : "Not available in this browser (no WebCodecs)",
    () => [
      chips(["1080 × 1920", "2160 × 3840"], opts.videoSize, (v) => { opts.videoSize = v; persist(); videoRow.draw(); }, "Size"),
      chips(["10 s", "20 s", "30 s"], opts.videoLength, (v) => { opts.videoLength = v; persist(); videoRow.draw(); }, "Length"),
      chips(["Multi-seed", "Code order", "Sweep", "By length"], opts.videoOrder, (v) => { opts.videoOrder = v; persist(); }, "Order"),
      chips(["Fit", "Fill"], opts.framing, (v) => { opts.framing = v; persist(); }, "Framing"),
      (() => {
        const cb = h("input", { type: "checkbox" }) as HTMLInputElement;
        cb.checked = opts.sound;
        cb.onchange = () => { opts.sound = cb.checked; persist(); };
        return h("label", { class: "toggle" }, [cb, h("span", {}, "Sound · Slow Bloom")]);
      })(),
    ],
    () => (opts.videoSize === "1080 × 1920" ? "9:16 social" : "9:16 exhibition"),
  );

  body.append(
    dest,
    h("section", { style: "display:flex;flex-direction:column;gap:4px" }, [h("span", { class: "label", style: "margin-bottom:6px" }, "Files"), svgRow.row, masterRow.row, previewRow.row, videoRow.row]),
  );
  const results = h("section", { style: "display:flex;flex-direction:column;gap:10px" });
  body.append(results);

  const count = () => [opts.svg, opts.master, opts.preview, opts.video && videoSupported()].filter(Boolean).length;
  const updateGo = () => {
    const n = count();
    go.textContent = n ? `Export ${n} file${n > 1 ? "s" : ""}` : "Nothing ticked";
    (go as HTMLButtonElement).disabled = n === 0;
  };
  updateGo();

  // ---------------- run
  let ctrl: AbortController | null = null;
  cancel.onclick = () => ctrl?.abort();

  go.onclick = async () => {
    if (useFolder && !(await ensureFolderPermission())) useFolder = false;
    p.exportVersion = (p.exportVersion ?? 0) + 1;
    o.onVersion();
    const v = "v" + String(p.exportVersion).padStart(3, "0");
    const date = new Date().toISOString().slice(0, 10);
    const s = slug(p.name);
    const folder = `${new Date(p.created).toISOString().slice(0, 7)}_${s}`;
    const dirs = (kind: string) => ["projects", folder, "exports", kind];
    const base = `${date}_${s}`;
    ctrl = new AbortController();
    const signal = ctrl.signal;
    (go as HTMLButtonElement).disabled = true;
    cancel.style.display = "";
    clear(results).append(h("span", { class: "label" }, `Export ${v}`));

    type Job = { name: string; kind: string; mime: string; run: (sink: (c: Uint8Array) => void | Promise<void>, prog: (f: number, label?: string) => void) => Promise<string | void> };
    const jobs: Job[] = [];
    if (opts.svg) jobs.push({
      name: `${base}_${fmt}_pens_${v}.svg`, kind: "plot", mime: "image/svg+xml",
      run: async (sink) => { await sink(new TextEncoder().encode(layerSvg(p.sheet, o.result.layers, p.name))); },
    });
    if (opts.master) {
      const ext = opts.masterFormat === "JPEG" ? "jpg" : "png";
      jobs.push({
        name: `${base}_${fmt}_${opts.dpi}dpi_${v}.${ext}`, kind: "print", mime: opts.masterFormat === "JPEG" ? "image/jpeg" : "image/png",
        run: async (sink, prog) => {
          const r = await renderRaster({ sheet: p.sheet, layers: o.result.layers, format: ext === "jpg" ? "jpeg" : "png", dpi: +opts.dpi, quality: 95, sink, onProgress: prog, signal });
          return `${r.w} × ${r.h} px`;
        },
      });
    }
    if (opts.preview) jobs.push({
      name: `${base}_${fmt}_preview_${v}.jpg`, kind: "print", mime: "image/jpeg",
      run: async (sink, prog) => {
        const r = await renderRaster({ sheet: p.sheet, layers: o.result.layers, format: "jpeg", longEdge: parseInt(opts.previewEdge), quality: 88, sink, onProgress: prog, signal });
        return `${r.w} × ${r.h} px`;
      },
    });
    if (opts.video && videoSupported()) {
      const big = opts.videoSize !== "1080 × 1920";
      const order: Order = ({ "Multi-seed": "multiseed", "Code order": "code", Sweep: "sweep", "By length": "length" } as const)[opts.videoOrder];
      jobs.push({
        name: `${base}_9x16_${big ? "2160p" : "1080p"}_${v}.mp4`, kind: "video", mime: "video/mp4",
        run: async (sink, prog) => {
          const secs = parseInt(opts.videoLength);
          const r = await renderVideo({
            sheet: p.sheet, layers: o.result.layers, width: big ? 2160 : 1080, height: big ? 3840 : 1920, fps: 30,
            duration: secs - 1.5, hold: 1.5, order, seedPoints: 5, seed: p.seed, framing: opts.framing === "Fit" ? "fit" : "fill",
            sound: opts.sound, bitrate: big ? 45_000_000 : 16_000_000, sink, onProgress: prog, signal,
          });
          return `${r.video}${r.audio ? " + " + r.audio : " · no sound encoder in this browser"}`;
        },
      });
    }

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
        const secs = ((performance.now() - t0) / 1000).toFixed(1);
        status.textContent = `${fmtBytes(saved.bytes)} · ${secs} s${info ? " · " + info : ""}`;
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
        (status as HTMLElement).style.color = err.name === "AbortError" ? "" : "#E8A598";
      }
    }
    cancel.style.display = "none";
    updateGo();
  };
}
