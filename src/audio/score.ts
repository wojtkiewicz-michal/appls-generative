// Generative soundtrack, theme "Slow Bloom" (first of the five themes).
// Minimal and abstract: isolated tones and air most of the time; a legible
// phrase only at convergence moments. The drawing shapes the material
// (long strokes = long tones) but the music keeps its own clock.
import { mulberry32 } from "../runtime/noise";

export interface ScoreInput {
  duration: number; // seconds
  strokes: { t: number; len: number }[]; // stroke start times (s) and lengths (mm)
  convergence: number[]; // times (s)
  seed: number;
  pace?: number; // 0..1
}

const SR = 48000;
const D_DORIAN = [0, 2, 3, 5, 7, 9, 10];
const midiHz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

function impulse(ctx: BaseAudioContext, seconds: number, rand: () => number): AudioBuffer {
  const n = Math.floor(seconds * ctx.sampleRate);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < n; i++) d[i] = (rand() * 2 - 1) * Math.pow(1 - i / n, 3.2);
  }
  return buf;
}

function tone(ctx: BaseAudioContext, out: AudioNode, t: number, hz: number, dur: number, vel: number) {
  // soft felt-like tone: sine + quiet octave partial, fast attack, long decay
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vel, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(Math.min(9000, hz * 6), t);
  lp.frequency.exponentialRampToValueAtTime(Math.max(200, hz * 1.5), t + dur);
  g.connect(lp).connect(out);
  for (const [mult, amp] of [[1, 1], [2, 0.18], [3.01, 0.05]] as const) {
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.value = hz * mult;
    const a = ctx.createGain();
    a.gain.value = amp;
    o.connect(a).connect(g);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
}

export async function renderScore(inp: ScoreInput): Promise<AudioBuffer> {
  const rand = mulberry32(inp.seed);
  const dur = inp.duration;
  const ctx = new OfflineAudioContext(2, Math.ceil(SR * dur), SR);

  const master = ctx.createGain();
  master.gain.value = 0.9;
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.ratio.value = 3;
  master.connect(comp).connect(ctx.destination);

  const verb = ctx.createConvolver();
  verb.buffer = impulse(ctx, 3.2, rand);
  const wet = ctx.createGain();
  wet.gain.value = 0.42;
  verb.connect(wet).connect(master);
  const dry = ctx.createGain();
  dry.gain.value = 0.7;
  dry.connect(master);
  const bus = ctx.createGain();
  bus.connect(dry);
  bus.connect(verb);

  // --- pad: open fifths on D, filter swells peak at convergence moments
  const padGain = ctx.createGain();
  padGain.gain.setValueAtTime(0, 0);
  padGain.gain.linearRampToValueAtTime(0.05, Math.min(3, dur * 0.3));
  const padLp = ctx.createBiquadFilter();
  padLp.type = "lowpass";
  padLp.Q.value = 0.7;
  padLp.frequency.setValueAtTime(320, 0);
  for (const c of inp.convergence) {
    padLp.frequency.setTargetAtTime(1600, Math.max(0, c - 1.6), 0.6);
    padLp.frequency.setTargetAtTime(380, c + 0.4, 1.2);
    padGain.gain.setTargetAtTime(0.085, Math.max(0, c - 1.5), 0.5);
    padGain.gain.setTargetAtTime(0.045, c + 0.6, 1.0);
  }
  padGain.gain.setTargetAtTime(0, dur - 1.2, 0.35);
  padGain.connect(padLp).connect(bus);
  for (const [m, det] of [[38, -4], [45, 3], [52, -2], [57, 5]] as const) {
    const o = ctx.createOscillator();
    o.type = "triangle";
    o.frequency.value = midiHz(m);
    o.detune.value = det;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07 + rand() * 0.08;
    const lfoG = ctx.createGain();
    lfoG.gain.value = 6;
    lfo.connect(lfoG).connect(o.detune);
    o.connect(padGain);
    o.start(0);
    lfo.start(0);
    o.stop(dur);
    lfo.stop(dur);
  }

  // --- air: quiet filtered noise
  const nbuf = ctx.createBuffer(1, SR * 2, SR);
  const nd = nbuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = rand() * 2 - 1;
  const noise = ctx.createBufferSource();
  noise.buffer = nbuf;
  noise.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = "bandpass";
  bp.frequency.value = 2400;
  bp.Q.value = 0.6;
  const ng = ctx.createGain();
  ng.gain.value = 0.006;
  noise.connect(bp).connect(ng).connect(bus);
  noise.start(0);
  noise.stop(dur);

  // --- fragments: a sparse selection of strokes become isolated tones
  const pace = inp.pace ?? 0.35;
  const minGap = 1.4 - pace; // seconds between fragments
  const quiet = (t: number) => inp.convergence.some((c) => Math.abs(t - c) < 1.2);
  let last = -10;
  const sorted = [...inp.strokes].sort((a, b) => a.t - b.t);
  const maxLen = Math.max(1, ...sorted.map((s) => s.len));
  for (const s of sorted) {
    if (s.t - last < minGap * (0.6 + rand() * 0.9) || quiet(s.t) || s.t > dur - 1.5) continue;
    if (rand() > 0.55) continue;
    last = s.t;
    const deg = D_DORIAN[Math.floor(rand() * 7)];
    const oct = rand() < 0.6 ? 62 : rand() < 0.5 ? 74 : 50;
    const length = 0.6 + 3.2 * Math.pow(s.len / maxLen, 0.6); // longer lines, longer tones
    tone(ctx, bus, s.t, midiHz(oct + deg), length, 0.05 + rand() * 0.05);
  }

  // --- convergence: a short legible phrase, then it dissolves again
  const phrase = [69, 65, 64, 62]; // A F E D
  inp.convergence.forEach((c, k) => {
    const beat = 0.62 - pace * 0.15;
    const notes = k === inp.convergence.length - 1 ? phrase : phrase.slice(0, 2 + (k % 2));
    notes.forEach((m, i) => tone(ctx, bus, c + i * beat, midiHz(m), 2.6, 0.11));
    tone(ctx, bus, c, midiHz(38), 3.5, 0.07);
  });

  const buf = await ctx.startRendering();
  // loudness: bring the mix up to about -16 dBFS RMS, peaks below -1 dBFS
  let peak = 0, sum = 0, n = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sum += v * v; n++; }
  }
  const rms = Math.sqrt(sum / Math.max(1, n));
  const gain = Math.min(Math.pow(10, -16 / 20) / Math.max(rms, 1e-6), Math.pow(10, -1 / 20) / Math.max(peak, 1e-6));
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] *= gain;
  }
  return buf;
}
