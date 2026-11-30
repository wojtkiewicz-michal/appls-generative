// Video export: the drawing appears stroke by stroke, rendered frame by frame,
// encoded with WebCodecs and packed into MP4 with the generated soundtrack.
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { LayerData, Polyline, SheetSpec } from "../model";
import { drawPartial, type View } from "../render/draw";
import { mulberry32 } from "../runtime/noise";
import { renderScore } from "../audio/score";
import type { Sink } from "./jpeg";

export type Order = "code" | "multiseed" | "sweep" | "length";

export interface VideoJob {
  sheet: SheetSpec;
  layers: LayerData[];
  width: number;
  height: number;
  fps: number;
  duration: number; // drawing time, seconds
  hold: number; // seconds on the finished piece
  order: Order;
  seedPoints?: number;
  seed: number;
  framing: "fit" | "fill";
  sound: boolean;
  bitrate: number;
  sink: Sink;
  onProgress?: (f: number, label: string) => void;
  signal?: AbortSignal;
}

interface Stroke {
  path: Polyline;
  color: string;
  width: number;
  len: number;
  start: number; // seconds
  end: number;
}

function plen(p: Polyline) {
  let L = 0;
  for (let i = 1; i < p.length; i++) L += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return L;
}

export function orderStrokes(job: Pick<VideoJob, "layers" | "order" | "seedPoints" | "seed" | "sheet" | "duration">): { strokes: Stroke[]; seeds: [number, number][] } {
  const all: Stroke[] = [];
  for (const l of job.layers) for (const p of l.paths) all.push({ path: p, color: l.color, width: l.width, len: plen(p), start: 0, end: 0 });
  const rnd = mulberry32(job.seed ^ 0x51ed);
  const seeds: [number, number][] = [];
  const mid = (p: Polyline) => p[Math.floor(p.length / 2)];
  if (job.order === "multiseed") {
    const n = job.seedPoints ?? 5;
    for (let i = 0; i < n; i++) seeds.push([job.sheet.w * (0.1 + 0.8 * rnd()), job.sheet.h * (0.1 + 0.8 * rnd())]);
    const key = (s: Stroke) => Math.min(...seeds.map(([x, y]) => Math.hypot(mid(s.path)[0] - x, mid(s.path)[1] - y)));
    all.sort((a, b) => key(a) - key(b));
  } else if (job.order === "sweep") {
    all.sort((a, b) => mid(a.path)[1] - mid(b.path)[1]);
  } else if (job.order === "length") {
    all.sort((a, b) => a.len - b.len);
  }
  // timing: strokes overlap a little; each takes time proportional to its length
  const total = all.reduce((a, s) => a + s.len, 0) || 1;
  const overlap = 0.65; // 0 = strictly one after another
  let t = 0;
  const span = job.duration;
  const scale = span / (total * (1 - overlap) + (all.length ? all[all.length - 1].len * overlap : 0) || 1);
  for (const s of all) {
    s.start = t;
    s.end = t + s.len * scale;
    t += s.len * scale * (1 - overlap);
  }
  const maxEnd = Math.max(...all.map((s) => s.end), 1e-6);
  for (const s of all) {
    s.start *= span / maxEnd;
    s.end *= span / maxEnd;
  }
  return { strokes: all, seeds };
}

const AVC = ["avc1.640034", "avc1.640033", "avc1.640028", "avc1.4d0034", "avc1.4d0028", "avc1.42003e", "avc1.42001f"];

async function pickVideoCodec(w: number, h: number, bitrate: number, fps: number) {
  for (const codec of AVC) {
    const cfg: VideoEncoderConfig = { codec, width: w, height: h, bitrate, framerate: fps, avc: { format: "avc" } };
    try {
      const s = await VideoEncoder.isConfigSupported(cfg);
      if (s.supported) return { cfg, mux: "avc" as const };
    } catch { /* try next */ }
  }
  const vp9: VideoEncoderConfig = { codec: "vp09.00.40.08", width: w, height: h, bitrate, framerate: fps };
  if ((await VideoEncoder.isConfigSupported(vp9)).supported) return { cfg: vp9, mux: "vp9" as const };
  throw new Error("This browser cannot encode video at this size.");
}

async function pickAudioCodec() {
  if (typeof AudioEncoder === "undefined") return null;
  const base = { sampleRate: 48000, numberOfChannels: 2 };
  const aac: AudioEncoderConfig = { codec: "mp4a.40.2", bitrate: 256000, ...base };
  try { if ((await AudioEncoder.isConfigSupported(aac)).supported) return { cfg: aac, mux: "aac" as const }; } catch { /* next */ }
  const opus: AudioEncoderConfig = { codec: "opus", bitrate: 192000, ...base };
  try { if ((await AudioEncoder.isConfigSupported(opus)).supported) return { cfg: opus, mux: "opus" as const }; } catch { /* none */ }
  return null;
}

export function videoSupported() {
  return typeof VideoEncoder !== "undefined" && typeof VideoFrame !== "undefined";
}

export async function renderVideo(job: VideoJob): Promise<{ audio: string | null; video: string }> {
  if (!videoSupported()) throw new Error("This browser has no video encoder (WebCodecs).");
  const { width: W, height: H, fps } = job;
  const total = job.duration + job.hold;
  const frames = Math.round(total * fps);
  const { strokes } = orderStrokes(job);

  // frame layout: the sheet fitted (whole sheet visible) or filling the frame
  const k = job.framing === "fit" ? Math.min((W * 0.88) / job.sheet.w, (H * 0.88) / job.sheet.h) : Math.max(W / job.sheet.w, H / job.sheet.h);
  const sw = job.sheet.w * k;
  const sh = job.sheet.h * k;
  const view: View = { scale: k, ox: (W - sw) / 2, oy: (H - sh) / 2 };

  const vc = await pickVideoCodec(W, H, job.bitrate, fps);
  const ac = job.sound ? await pickAudioCodec() : null;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: vc.mux, width: W, height: H, frameRate: fps },
    ...(ac ? { audio: { codec: ac.mux, numberOfChannels: 2, sampleRate: 48000 } } : {}),
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });

  let encErr: Error | null = null;
  const venc = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (e) => (encErr = e as Error),
  });
  venc.configure(vc.cfg);

  // canvases: accumulated finished strokes + the frame
  const mk = (w: number, h: number) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return { c, x: c.getContext("2d")! };
  };
  const acc = mk(W, H);
  const frame = mk(W, H);
  acc.x.lineCap = acc.x.lineJoin = "round";
  frame.x.lineCap = frame.x.lineJoin = "round";
  const done = new Uint8Array(strokes.length);
  const minW = 1.1 * (W / 1080); // thin nibs stay visible on phones
  let firstOpen = 0;

  for (let f = 0; f < frames; f++) {
    if (job.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
    if (encErr) throw encErr;
    const t = f / fps;
    // move strokes finished by now onto the accumulation canvas
    for (let i = firstOpen; i < strokes.length && strokes[i].start <= t; i++) {
      const s = strokes[i];
      if (!done[i] && s.end <= t) {
        acc.x.strokeStyle = s.color;
        acc.x.lineWidth = Math.max(minW, s.width * k);
        drawPartial(acc.x, s.path, s.len + 1, view);
        done[i] = 1;
      }
    }
    while (firstOpen < strokes.length && done[firstOpen]) firstOpen++;

    const fx = frame.x;
    fx.fillStyle = job.sheet.paper;
    fx.fillRect(0, 0, W, H);
    if (job.framing === "fit") {
      // a hairline shadow so the sheet reads against the same-coloured frame
      fx.strokeStyle = "rgba(0,0,0,0.08)";
      fx.lineWidth = 1;
      fx.strokeRect(view.ox - 0.5, view.oy - 0.5, sw + 1, sh + 1);
    }
    fx.drawImage(acc.c, 0, 0);
    // strokes in progress
    let pen: [number, number] | null = null;
    for (let i = firstOpen; i < strokes.length && strokes[i].start <= t; i++) {
      if (done[i]) continue;
      const s = strokes[i];
      const u = (t - s.start) / Math.max(1e-6, s.end - s.start);
      fx.strokeStyle = s.color;
      fx.lineWidth = Math.max(minW, s.width * k);
      pen = drawPartial(fx, s.path, s.len * u, view);
    }
    if (pen && t < job.duration) {
      fx.strokeStyle = "rgba(28,27,25,0.55)";
      fx.lineWidth = 1.5;
      fx.beginPath();
      fx.arc(view.ox + pen[0] * k, view.oy + pen[1] * k, 7, 0, Math.PI * 2);
      fx.stroke();
    }
    const vf = new VideoFrame(frame.c, { timestamp: Math.round((f * 1e6) / fps), duration: Math.round(1e6 / fps) });
    venc.encode(vf, { keyFrame: f % (fps * 2) === 0 });
    vf.close();
    while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
    if (f % 10 === 0) {
      job.onProgress?.((f / frames) * (ac ? 0.85 : 1), "Rendering frames");
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  await venc.flush();
  venc.close();

  if (ac) {
    job.onProgress?.(0.88, "Composing sound");
    const conv = [job.duration * 0.22, job.duration * 0.57, job.duration];
    const buf = await renderScore({
      duration: total,
      strokes: strokes.map((s) => ({ t: s.start, len: s.len })),
      convergence: conv,
      seed: job.seed,
    });
    job.onProgress?.(0.94, "Encoding sound");
    const aenc = new AudioEncoder({
      output: (chunk, meta) => {
        if (ac.mux === "aac" && meta?.decoderConfig) {
          // AAC-LC, 48 kHz, stereo. Written explicitly: some Safari builds report a wrong description.
          meta = { ...meta, decoderConfig: { ...meta.decoderConfig, description: new Uint8Array([0x11, 0x90]) } };
        }
        muxer.addAudioChunk(chunk, meta);
      },
      error: (e) => (encErr = e as Error),
    });
    aenc.configure(ac.cfg);
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);
    const N = 1024;
    for (let i = 0; i < buf.length; i += N) {
      const n = Math.min(N, buf.length - i);
      const data = new Float32Array(n * 2);
      data.set(L.subarray(i, i + n), 0);
      data.set(R.subarray(i, i + n), n);
      const ad = new AudioData({ format: "f32-planar", sampleRate: 48000, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((i / 48000) * 1e6), data });
      aenc.encode(ad);
      ad.close();
    }
    await aenc.flush();
    aenc.close();
    if (encErr) throw encErr;
  }

  muxer.finalize();
  await job.sink(new Uint8Array(target.buffer));
  job.onProgress?.(1, "Done");
  return { audio: ac ? ac.cfg.codec : null, video: vc.cfg.codec };
}
