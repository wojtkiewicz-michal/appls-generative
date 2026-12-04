// Motion mode: instead of revealing finished strokes, the sketch is run again for every frame with s.time,
// and each frame shows everything that run drew (wind in leaves, drifting fields, growth over time).
// Used by the Animate-track preview and the video export.
import type { AnimSettings, LayerData, PrintSettings, SheetSpec } from "../model";
import type { ScoreInput } from "../audio/score";
import { bbox, type View } from "../render/draw";
import { drawBrushStroke, layerBrush, pathColours } from "../brushes/render";

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Frame view. Computed once from the first frame, so "fill" framing does not jitter as the drawing moves. */
export function motionView(W: number, H: number, sheet: SheetSpec, a: AnimSettings, layers: LayerData[]): View {
  if (a.framing === "fill") {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const l of layers) for (const p of l.paths) {
      const b = bbox(p);
      x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    }
    if (!isFinite(x0)) { x0 = 0; y0 = 0; x1 = sheet.w; y1 = sheet.h; }
    const k = Math.max(W / (x1 - x0), H / (y1 - y0)) * 1.01;
    return { scale: k, ox: W / 2 - ((x0 + x1) / 2) * k, oy: H / 2 - ((y0 + y1) / 2) * k };
  }
  const k = Math.min((W * 0.88) / sheet.w, (H * 0.88) / sheet.h);
  return { scale: k, ox: (W - sheet.w * k) / 2, oy: (H - sheet.h * k) / 2 };
}

/** Paint one Motion frame: the paper, then every stroke of every layer (plain pens batched per colour, or brushes). */
export function drawMotionFrame(ctx: Ctx, W: number, H: number, sheet: SheetSpec, layers: LayerData[], a: AnimSettings, print: PrintSettings | undefined, v: View) {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = sheet.paper;
  ctx.fillRect(0, 0, W, H);
  if (a.framing === "fit") {
    ctx.strokeStyle = "rgba(0,0,0,0.08)";
    ctx.lineWidth = 1;
    ctx.strokeRect(v.ox - 0.5, v.oy - 0.5, sheet.w * v.scale + 1, sheet.h * v.scale + 1);
  }
  const minW = 1.1 * (W / 1080);
  layers.forEach((l, li) => {
    const cols = pathColours(l, print?.colour[l.name]);
    if (a.brushes) {
      const b = layerBrush(l, print);
      l.paths.forEach((p, i) => drawBrushStroke(ctx, p, b, cols[i], v, [li, i], { paper: sheet.paper, minPx: minW }));
      return;
    }
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = Math.max(minW, l.width * v.scale);
    const groups = new Map<string, number[]>();
    cols.forEach((c, i) => {
      let g = groups.get(c);
      if (!g) groups.set(c, (g = []));
      g.push(i);
    });
    for (const [c, idx] of groups) {
      ctx.strokeStyle = c;
      ctx.beginPath();
      let n = 0;
      for (const i of idx) {
        const p = l.paths[i];
        ctx.moveTo(v.ox + p[0][0] * v.scale, v.oy + p[0][1] * v.scale);
        for (let q = 1; q < p.length; q++) ctx.lineTo(v.ox + p[q][0] * v.scale, v.oy + p[q][1] * v.scale);
        // small batches: one huge path is slow to stroke in some browsers
        if (++n === 400) { ctx.stroke(); ctx.beginPath(); n = 0; }
      }
      ctx.stroke();
    }
  });
  ctx.restore();
}

/**
 * Soundtrack for a Motion animation. There are no stroke reveals to follow, so the music is ambient: meeting points
 * about every 10 s, and the last 2 s left to the natural decay while the image keeps moving.
 */
export function motionScore(a: AnimSettings): ScoreInput {
  const total = Math.max(3, a.length);
  const hold = Math.min(2, total * 0.2);
  const L = total - hold;
  const convergence: number[] = [];
  const n = Math.max(0, Math.round(L / 10) - 1);
  for (let i = 1; i <= n; i++) convergence.push((L * i) / (n + 1));
  convergence.push(L);
  return { theme: a.theme, length: L, hold, convergence, seed: a.musicSeed, pace: a.pace, coupling: 0, legibility: a.legibility, strokes: [] };
}
