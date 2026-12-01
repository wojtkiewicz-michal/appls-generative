// Draws one frame of the animation at time t. Used by the in-app preview and the video export.
import type { AnimSettings, Polyline, PrintSettings, SheetSpec } from "../model";
import type { View } from "../render/draw";
import { drawPartial, bbox } from "../render/draw";
import type { Timeline, TStroke } from "./timeline";
import { drawBrushStroke, layerBrush } from "../brushes/render";
import type { LayerData } from "../model";
import type { BrushDef } from "../brushes/library";

type Canvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function makeCanvas(w: number, h: number): { c: Canvas; x: Ctx } {
  if (typeof document !== "undefined") {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return { c, x: c.getContext("2d")! };
  }
  const c = new OffscreenCanvas(w, h);
  return { c, x: c.getContext("2d")! };
}

/** Sub-path between two arc-length positions (mm). */
export function subPath(p: Polyline, a: number, b: number): Polyline {
  const out: Polyline = [];
  let acc = 0;
  for (let i = 1; i < p.length; i++) {
    const [x0, y0] = p[i - 1], [x1, y1] = p[i];
    const d = Math.hypot(x1 - x0, y1 - y0);
    const s0 = acc, s1 = acc + d;
    if (s1 >= a && s0 <= b && d > 0) {
      const t0 = Math.max(0, (a - s0) / d), t1 = Math.min(1, (b - s0) / d);
      if (!out.length) out.push([x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0]);
      out.push([x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1]);
    }
    acc = s1;
    if (acc > b) break;
  }
  return out.length > 1 ? out : [p[0], p[0]];
}

export class Painter {
  view: View;
  private acc: { c: Canvas; x: Ctx };
  private full: { c: Canvas; x: Ctx } | null = null;
  private done: Uint8Array;
  private first = 0;
  private lastT = -1;
  private brushes: BrushDef[];
  private minW: number;

  constructor(
    private W: number,
    private H: number,
    private sheet: SheetSpec,
    private tl: Timeline,
    private a: AnimSettings,
    layers: LayerData[],
    print?: PrintSettings,
  ) {
    this.view = this.frameView();
    this.acc = makeCanvas(W, H);
    this.done = new Uint8Array(tl.strokes.length);
    this.brushes = layers.map((l) => layerBrush(l, print));
    this.minW = 1.1 * (W / 1080);
  }

  private frameView(): View {
    const { W, H, sheet } = this;
    if (this.a.framing === "fill") {
      // fill the whole frame with the drawing itself (not the paper margins)
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const s of this.tl.strokes) {
        const b = bbox(s.path);
        x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
      }
      if (!isFinite(x0)) { x0 = 0; y0 = 0; x1 = sheet.w; y1 = sheet.h; }
      const k = Math.max(W / (x1 - x0), H / (y1 - y0)) * 1.01;
      return { scale: k, ox: W / 2 - ((x0 + x1) / 2) * k, oy: H / 2 - ((y0 + y1) / 2) * k };
    }
    const k = Math.min((W * 0.88) / sheet.w, (H * 0.88) / sheet.h);
    return { scale: k, ox: (W - sheet.w * k) / 2, oy: (H - sheet.h * k) / 2 };
  }

  private drawStroke(x: Ctx, s: TStroke, part: number, alpha = 1, widthScale = 1): [number, number] | null {
    const v = this.view;
    const brush = this.a.brushes ? this.brushes[s.layer] : null;
    const reveal = this.a.reveal;
    let path = s.path;
    if (part < 1 && (reveal === "draw" || reveal === "middle")) {
      path = reveal === "draw" ? subPath(s.path, 0, s.len * part) : subPath(s.path, (s.len * (1 - part)) / 2, (s.len * (1 + part)) / 2);
    }
    if (brush) {
      drawBrushStroke(x, path, brush, s.color, v, [s.layer, s.index], { paper: this.sheet.paper, minPx: this.minW, alpha, widthScale });
    } else {
      x.save();
      x.globalAlpha = alpha;
      x.strokeStyle = s.color;
      x.lineCap = x.lineJoin = "round";
      x.lineWidth = Math.max(this.minW, s.width * v.scale) * widthScale;
      drawPartial(x, path, Infinity, v);
      x.restore();
    }
    return reveal === "draw" && part < 1 ? path[path.length - 1] : null;
  }

  private reset() {
    this.acc.x.clearRect(0, 0, this.W, this.H);
    this.done.fill(0);
    this.first = 0;
  }

  /** Paint the frame for time t (seconds) onto ctx (W×H). */
  draw(ctx: Ctx, t: number) {
    const { W, H, tl } = this;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = this.sheet.paper;
    ctx.fillRect(0, 0, W, H);
    if (this.a.framing === "fit") {
      const v = this.view;
      ctx.strokeStyle = "rgba(0,0,0,0.08)";
      ctx.lineWidth = 1;
      ctx.strokeRect(v.ox - 0.5, v.oy - 0.5, this.sheet.w * v.scale + 1, this.sheet.h * v.scale + 1);
    }
    if (this.a.reveal === "wipe") {
      if (!this.full) {
        this.full = makeCanvas(W, H);
        for (const s of tl.strokes) this.drawStroke(this.full.x, s, 1);
      }
      const u = Math.min(1, Math.max(0, t / tl.length));
      const r = (this.a.angle * Math.PI) / 180;
      const R = Math.hypot(W, H) / 2;
      ctx.save();
      ctx.translate(W / 2, H / 2);
      ctx.rotate(r);
      ctx.beginPath();
      ctx.rect(-R, -R, 2 * R * u, 2 * R);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clip();
      ctx.drawImage(this.full.c as CanvasImageSource, 0, 0);
      ctx.restore();
      ctx.restore();
      return;
    }
    if (t < this.lastT) this.reset();
    this.lastT = t;
    const S = tl.strokes;
    for (let i = this.first; i < S.length && S[i].start <= t; i++) {
      if (!this.done[i] && S[i].end <= t) {
        this.drawStroke(this.acc.x, S[i], 1);
        this.done[i] = 1;
      }
    }
    while (this.first < S.length && this.done[this.first]) this.first++;
    ctx.drawImage(this.acc.c as CanvasImageSource, 0, 0);
    let pen: [number, number] | null = null;
    for (let i = this.first; i < S.length && S[i].start <= t; i++) {
      if (this.done[i]) continue;
      const s = S[i];
      const u = Math.min(1, (t - s.start) / Math.max(1e-6, s.end - s.start));
      const rv = this.a.reveal;
      const e = rv === "fade" ? this.drawStroke(ctx, s, 1, u) : rv === "build" ? this.drawStroke(ctx, s, 1, Math.min(1, u * 1.4), 0.45 + 0.55 * u) : this.drawStroke(ctx, s, u);
      if (e) pen = e;
    }
    if (pen && t < tl.length && !this.a.brushes) {
      const v = this.view;
      ctx.strokeStyle = "rgba(28,27,25,0.5)";
      ctx.lineWidth = 1.5 * (W / 1080);
      ctx.beginPath();
      ctx.arc(v.ox + pen[0] * v.scale, v.oy + pen[1] * v.scale, 7 * (W / 1080), 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
