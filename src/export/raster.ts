// Single-file raster export. The image is drawn in small tiles and streamed into the
// encoder band by band, so A1/A0 at 300 dpi work within iPad Safari's canvas limits.
import type { LayerData, SheetSpec } from "../model";
import { drawSheet, type Bbox, type View } from "../render/draw";
import { SRGB_ICC } from "./icc";
import { JpegStreamEncoder, type Sink } from "./jpeg";
import { PngStreamEncoder } from "./png";

export interface RasterJob {
  sheet: SheetSpec;
  layers: LayerData[];
  format: "jpeg" | "png";
  dpi?: number; // master: pixels from physical size
  longEdge?: number; // preview: fixed long edge in px
  quality?: number;
  sink: Sink;
  onProgress?: (f: number) => void;
  signal?: AbortSignal;
  /** custom painter (print track with brushes); defaults to plain pens */
  draw?: (ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, v: View, clip: Bbox) => void;
}

export function rasterSize(sheet: SheetSpec, dpi?: number, longEdge?: number) {
  const scale = longEdge ? longEdge / Math.max(sheet.w, sheet.h) : (dpi ?? 300) / 25.4;
  return { scale, w: Math.round(sheet.w * scale), h: Math.round(sheet.h * scale) };
}

const BAND = 256; // rows per band (multiple of 8 for JPEG)
const TILE = 4096; // max tile width

function makeCanvas(w: number, h: number) {
  if (typeof OffscreenCanvas !== "undefined") {
    const c = new OffscreenCanvas(w, h);
    return { c, ctx: c.getContext("2d", { willReadFrequently: true })! };
  }
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return { c, ctx: c.getContext("2d", { willReadFrequently: true })! };
}

export async function renderRaster(job: RasterJob): Promise<{ w: number; h: number }> {
  const { scale, w: W, h: H } = rasterSize(job.sheet, job.dpi, job.longEdge);
  const dpi = job.longEdge ? Math.round(scale * 25.4) : job.dpi ?? 300;
  const enc =
    job.format === "jpeg"
      ? new JpegStreamEncoder(W, H, job.sink, { quality: job.quality ?? 95, dpi, icc: SRGB_ICC })
      : new PngStreamEncoder(W, H, job.sink, { dpi, icc: SRGB_ICC });
  await enc.start();
  const tileW = Math.min(W, TILE);
  const { ctx } = makeCanvas(tileW, BAND);
  const band = new Uint8ClampedArray(W * BAND * 4);
  for (let y0 = 0; y0 < H; y0 += BAND) {
    if (job.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
    const rows = Math.min(BAND, H - y0);
    for (let x0 = 0; x0 < W; x0 += tileW) {
      const cols = Math.min(tileW, W - x0);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = job.sheet.paper;
      ctx.fillRect(0, 0, tileW, BAND);
      const clip = { x0: x0 / scale, y0: y0 / scale, x1: (x0 + cols) / scale, y1: (y0 + rows) / scale };
      const v = { scale, ox: -x0, oy: -y0 };
      if (job.draw) job.draw(ctx, v, clip);
      else drawSheet(ctx, job.sheet, job.layers, v, { clip, paper: false });
      const img = ctx.getImageData(0, 0, cols, rows).data;
      for (let r = 0; r < rows; r++) band.set(img.subarray(r * cols * 4, (r + 1) * cols * 4), (r * W + x0) * 4);
    }
    await enc.addRows(band.subarray(0, rows * W * 4), rows);
    job.onProgress?.(Math.min(1, (y0 + rows) / H));
    await new Promise((r) => setTimeout(r, 0)); // keep the UI responsive
  }
  await enc.finish();
  return { w: W, h: H };
}
