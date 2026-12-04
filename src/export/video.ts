// Video export: frames from the animation painter, encoded with WebCodecs, packed into MP4
// with the generated soundtrack.
import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import type { AnimSettings, LayerData, PrintSettings, SheetSpec } from "../model";
import { buildTimeline } from "../anim/timeline";
import { Painter } from "../anim/painter";
import { drawMotionFrame, motionScore, motionView } from "../anim/motion";
import type { View } from "../render/draw";
import { renderScore } from "../audio/score";
import type { Sink } from "./jpeg";

export interface VideoJob {
  sheet: SheetSpec;
  layers: LayerData[];
  anim: AnimSettings;
  print?: PrintSettings;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  sink: Sink;
  onProgress?: (f: number, label: string) => void;
  signal?: AbortSignal;
  /** Motion mode: runs the sketch at time t (seconds) and returns what it drew. */
  frame?: (t: number) => Promise<LayerData[]>;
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
  const { width: W, height: H, fps, anim } = job;
  const motion = anim.motion && !!job.frame;
  const tl = motion ? null : buildTimeline(job.layers, job.sheet, anim, job.print);
  const total = tl ? tl.length + tl.hold : Math.max(1, anim.length);
  const frames = Math.round(total * fps);

  const vc = await pickVideoCodec(W, H, job.bitrate, fps);
  const ac = anim.sound ? await pickAudioCodec() : null;
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: vc.mux, width: W, height: H, frameRate: fps },
    ...(ac ? { audio: { codec: ac.mux, numberOfChannels: 2, sampleRate: 48000 } } : {}),
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });
  let encErr: Error | null = null;
  const venc = new VideoEncoder({ output: (chunk, meta) => muxer.addVideoChunk(chunk, meta), error: (e) => (encErr = e as Error) });
  venc.configure(vc.cfg);

  const frame = document.createElement("canvas");
  frame.width = W;
  frame.height = H;
  const fx = frame.getContext("2d")!;
  const painter = tl ? new Painter(W, H, job.sheet, tl, anim, job.layers, job.print) : null;
  let mview: View | null = null;
  for (let f = 0; f < frames; f++) {
    if (job.signal?.aborted) throw new DOMException("Export cancelled", "AbortError");
    if (encErr) throw encErr;
    if (painter) painter.draw(fx, f / fps);
    else {
      // Motion: run the sketch for this exact frame time, so the movement is smooth however slow a frame is
      const layers = await job.frame!(f / fps);
      mview ??= motionView(W, H, job.sheet, anim, layers);
      drawMotionFrame(fx, W, H, job.sheet, layers, anim, job.print, mview);
    }
    const vf = new VideoFrame(frame, { timestamp: Math.round((f * 1e6) / fps), duration: Math.round(1e6 / fps) });
    venc.encode(vf, { keyFrame: f % (fps * 2) === 0 });
    vf.close();
    while (venc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 4));
    if (f % 10 === 0) {
      job.onProgress?.((f / frames) * (ac ? 0.85 : 1), motion ? `Rendering frame ${f} of ${frames}` : "Rendering frames");
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  await venc.flush();
  venc.close();

  if (ac) {
    job.onProgress?.(0.88, "Composing sound");
    const buf = await renderScore(tl ? {
      theme: anim.theme, length: tl.length, hold: tl.hold, convergence: tl.convergence, seed: anim.musicSeed,
      pace: anim.pace, coupling: anim.coupling, legibility: anim.legibility,
      strokes: tl.strokes.map((s) => ({ t: s.start, len: s.len, layer: s.layer })),
    } : motionScore(anim));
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
