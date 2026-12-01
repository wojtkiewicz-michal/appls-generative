// Generative soundtracks. Minimal, abstract and deconstructed: fragments, texture and
// silence most of the time; legible melody only at convergence moments.
// The drawing shapes the material (long strokes = long sounds, density = activity, pen = register)
// but the music keeps its own clock. The music begins with the first mark, resolves on the
// last strokes, and the hold after the drawing is left to the natural decay.
import { mulberry32 } from "../runtime/noise";

export interface ScoreInput {
  theme: string;
  length: number; // drawing seconds
  hold: number; // seconds after the drawing
  strokes: { t: number; len: number; layer: number }[];
  convergence: number[]; // includes the end of the drawing
  seed: number;
  pace?: number; // 0..1
  coupling?: number; // 0..1
  legibility?: number; // 0..1
}

export const THEMES: { id: string; name: string; sub: string }[] = [
  { id: "phase-garden", name: "Phase Garden", sub: "felt piano, marimba, drifting cells" },
  { id: "circuit-weather", name: "Circuit Weather", sub: "granular, glitch, sub" },
  { id: "slow-bloom", name: "Slow Bloom", sub: "pad swells, isolated piano, tape" },
  { id: "felt-circuit", name: "Felt and Circuit", sub: "piano over broken arpeggio" },
  { id: "late-room", name: "Late Room", sub: "piano and double bass, sparse" },
];

const SR = 48000;
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

class Kit {
  private nb: AudioBuffer | null = null;
  constructor(public ctx: OfflineAudioContext, public out: AudioNode, public r: () => number) {}

  private env(t: number, peak: number, attack: number, dur: number) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, Math.max(0, t));
    g.gain.linearRampToValueAtTime(peak, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0005, t + Math.max(attack + 0.02, dur));
    return g;
  }
  private osc(type: OscillatorType, f: number, t: number, dur: number, dest: AudioNode, gain = 1, detune = 0) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    o.connect(g).connect(dest);
    o.start(Math.max(0, t));
    o.stop(t + dur + 0.05);
    return o;
  }
  lowpass(f: number, q = 0.7) {
    const b = this.ctx.createBiquadFilter();
    b.type = "lowpass";
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  }
  noiseBuf() {
    if (!this.nb) {
      this.nb = this.ctx.createBuffer(1, SR * 2, SR);
      const d = this.nb.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = this.r() * 2 - 1;
    }
    return this.nb;
  }
  /** soft felt piano */
  felt(t: number, m: number, dur: number, vel: number) {
    const f = hz(m);
    const g = this.env(t, vel, 0.012, dur);
    const lp = this.ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(Math.min(9000, f * 6), Math.max(0, t));
    lp.frequency.exponentialRampToValueAtTime(Math.max(200, f * 1.4), t + dur);
    g.connect(lp).connect(this.out);
    this.osc("sine", f, t, dur, g, 1);
    this.osc("sine", f * 2, t, dur, g, 0.16);
    this.osc("sine", f * 3.01, t, dur, g, 0.04);
  }
  /** marimba-like mallet */
  mallet(t: number, m: number, vel: number) {
    const f = hz(m);
    const g = this.env(t, vel, 0.004, 0.9);
    g.connect(this.out);
    this.osc("sine", f, t, 0.9, g, 1);
    const g2 = this.env(t, vel * 0.35, 0.002, 0.18);
    g2.connect(this.out);
    this.osc("sine", f * 3.93, t, 0.2, g2, 1);
  }
  /** plucked double bass */
  bass(t: number, m: number, dur: number, vel: number) {
    const f = hz(m);
    const g = this.env(t, vel, 0.008, dur);
    const lp = this.lowpass(f * 4, 1);
    lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + dur);
    g.connect(lp).connect(this.out);
    const o = this.osc("triangle", f * 1.01, t, dur, g, 1);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.08);
    this.osc("sine", f, t, dur, g, 0.6);
  }
  /** short grain: sine or filtered noise */
  grain(t: number, m: number, dur: number, vel: number, noisy = false) {
    const g = this.env(t, vel, 0.002, dur);
    g.connect(this.out);
    if (noisy) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuf();
      const bp = this.ctx.createBiquadFilter();
      bp.type = "bandpass";
      bp.frequency.value = hz(m);
      bp.Q.value = 8;
      src.connect(bp).connect(g);
      src.start(t, this.r() * 1.5);
      src.stop(t + dur + 0.02);
    } else this.osc("sine", hz(m), t, dur, g, 1);
  }
  /** FM bell */
  fm(t: number, m: number, dur: number, vel: number, index = 2.5) {
    const f = hz(m);
    const g = this.env(t, vel, 0.005, dur);
    g.connect(this.out);
    const car = this.ctx.createOscillator();
    car.frequency.value = f;
    const mod = this.ctx.createOscillator();
    mod.frequency.value = f * 1.41;
    const mg = this.ctx.createGain();
    mg.gain.setValueAtTime(f * index, t);
    mg.gain.exponentialRampToValueAtTime(f * 0.05, t + dur);
    mod.connect(mg).connect(car.frequency);
    car.connect(g);
    car.start(t);
    mod.start(t);
    car.stop(t + dur + 0.05);
    mod.stop(t + dur + 0.05);
  }
  /** brushed snare swish */
  brush(t: number, vel: number) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf();
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 3800;
    bp.Q.value = 0.8;
    const g = this.env(t, vel, 0.04, 0.32);
    src.connect(bp).connect(g).connect(this.out);
    src.start(t, this.r());
    src.stop(t + 0.4);
  }
  /** soft kick */
  kick(t: number, vel: number) {
    const g = this.env(t, vel, 0.003, 0.35);
    g.connect(this.out);
    const o = this.osc("sine", 110, t, 0.35, g, 1);
    o.frequency.exponentialRampToValueAtTime(45, t + 0.12);
  }
  /** short synth note for arpeggios */
  synth(t: number, m: number, dur: number, vel: number, cutoff = 1800) {
    const g = this.env(t, vel, 0.006, dur);
    const lp = this.lowpass(cutoff, 4);
    g.connect(lp).connect(this.out);
    this.osc("sawtooth", hz(m), t, dur, g, 0.5, -6);
    this.osc("sawtooth", hz(m), t, dur, g, 0.5, 6);
  }
  /** held pad with filter swells; it releases on the last stroke instead of fading over the hold */
  pad(notes: number[], t0: number, t1: number, level: number, swells: number[]) {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(level, t0 + 1.8);
    const lp = this.lowpass(340);
    for (const c of swells) {
      lp.frequency.setTargetAtTime(1500, Math.max(t0, c - 1.6), 0.6);
      lp.frequency.setTargetAtTime(380, c + 0.3, 1.0);
      g.gain.setTargetAtTime(level * 1.7, Math.max(t0, c - 1.5), 0.5);
      g.gain.setTargetAtTime(level, c + 0.5, 0.9);
    }
    g.gain.setTargetAtTime(0, t1, 0.35);
    g.connect(lp).connect(this.out);
    for (const m of notes) {
      const o = this.osc("triangle", hz(m), t0, t1 - t0 + 2.5, g, 1 / notes.length, (this.r() - 0.5) * 10);
      const lfo = this.ctx.createOscillator();
      lfo.frequency.value = 0.06 + this.r() * 0.08;
      const lg = this.ctx.createGain();
      lg.gain.value = 5;
      lfo.connect(lg).connect(o.detune);
      lfo.start(t0);
      lfo.stop(t1 + 2.5);
    }
  }
  /** quiet air / tape texture */
  air(t0: number, t1: number, level: number, centre = 2400) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf();
    src.loop = true;
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = centre;
    bp.Q.value = 0.6;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, t0);
    g.gain.linearRampToValueAtTime(level, t0 + 1.5);
    g.gain.setTargetAtTime(0, t1, 0.4);
    src.connect(bp).connect(g).connect(this.out);
    src.start(t0);
    src.stop(t1 + 2);
  }
}

function impulse(ctx: BaseAudioContext, seconds: number, r: () => number): AudioBuffer {
  const n = Math.floor(seconds * ctx.sampleRate);
  const buf = ctx.createBuffer(2, n, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < n; i++) d[i] = (r() * 2 - 1) * Math.pow(1 - i / n, 3.2);
  }
  return buf;
}

/** A sparse selection of stroke events, kept away from convergence moments. */
function fragments(inp: ScoreInput, r: () => number, minGap: number, prob: number) {
  const out: { t: number; len: number; layer: number }[] = [];
  let last = -10;
  const near = (t: number) => inp.convergence.some((c) => Math.abs(t - c) < 1.1);
  for (const s of [...inp.strokes].sort((a, b) => a.t - b.t)) {
    if (s.t - last < minGap * (0.6 + r() * 0.9) || near(s.t) || s.t > inp.length - 1.2) continue;
    if (r() > prob) continue;
    last = s.t;
    out.push(s);
  }
  return out;
}

export async function renderScore(inp: ScoreInput): Promise<AudioBuffer> {
  const r = mulberry32(inp.seed);
  const L = inp.length;
  const total = L + inp.hold;
  const ctx = new OfflineAudioContext(2, Math.ceil(SR * total), SR);
  const pace = inp.pace ?? 0.35;
  const coupling = inp.coupling ?? 0.35;
  const leg = inp.legibility ?? 0.25;

  const master = ctx.createGain();
  master.gain.setValueAtTime(1, 0);
  master.gain.setValueAtTime(1, Math.max(0, total - 0.3));
  master.gain.linearRampToValueAtTime(0, total); // only to avoid a click at the very end
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -18;
  comp.ratio.value = 3;
  master.connect(comp).connect(ctx.destination);
  const verb = ctx.createConvolver();
  verb.buffer = impulse(ctx, Math.max(1.2, Math.min(3, inp.hold + 0.6)), r);
  const wet = ctx.createGain();
  wet.gain.value = 0.42;
  verb.connect(wet).connect(master);
  const dry = ctx.createGain();
  dry.gain.value = 0.7;
  dry.connect(master);
  const bus = ctx.createGain();
  bus.connect(dry);
  bus.connect(verb);
  const k = new Kit(ctx, bus, r);

  const first = Math.max(0.05, Math.min(1, ...inp.strokes.map((s) => s.t)));
  const maxLen = Math.max(1, ...inp.strokes.map((s) => s.len));
  const conv = inp.convergence;
  const mid = conv.slice(0, -1);
  const phraseLen = 2 + Math.round(leg * 4);
  const beat = 0.62 - pace * 0.2;
  /** final phrase timed so its last note lands on the last stroke */
  const ending = (notes: number[], play: (t: number, m: number) => void) => notes.forEach((m, i) => play(L - (notes.length - 1 - i) * beat, m));

  switch (inp.theme) {
    case "phase-garden": {
      const avg = inp.strokes.reduce((a, s) => a + s.len, 0) / Math.max(1, inp.strokes.length);
      const cellLen = 3 + Math.round(Math.min(3, avg / 40));
      const cell = Array.from({ length: cellLen }, () => 62 + DORIAN[Math.floor(r() * 7)] + (r() < 0.3 ? 12 : 0));
      const voices = Math.min(3, 1 + new Set(inp.strokes.map((s) => s.layer)).size);
      k.air(first, L, 0.004, 3200);
      for (let v = 0; v < voices; v++) {
        const step = (0.32 - pace * 0.12) * (1 + v * 0.013);
        let t = first + v * step * 0.5;
        let i = 0;
        while (t < L - beat * (phraseLen + 1)) {
          const near = mid.find((c) => Math.abs(t - c) < 0.7);
          const busy = inp.strokes.some((s) => Math.abs(s.t - t) < 0.4);
          if (near !== undefined || (busy && r() < 0.3 + coupling * 0.4) || r() < 0.1) {
            const m = cell[i % cell.length] + (v === 2 ? -12 : 0);
            if (v === 1) k.mallet(t, m + 12, 0.05);
            else k.felt(t, m, 1.6, 0.05);
          }
          const snap = mid.find((c) => t < c && t + step >= c); // drift, then snap back to unison
          t = snap !== undefined ? snap : t + step;
          i++;
        }
      }
      for (const c of mid) cell.slice(0, phraseLen).forEach((m, i) => k.felt(c + i * beat, m, 2.4, 0.1));
      ending(cell.slice(0, phraseLen).concat([62]), (t, m) => { k.felt(t, m, 3, 0.11); k.mallet(t, m + 12, 0.04); });
      k.felt(L, 38, 4, 0.08);
      break;
    }
    case "circuit-weather": {
      k.air(first, L, 0.006, 1200);
      const sub = ctx.createGain();
      sub.gain.setValueAtTime(0, first);
      sub.gain.linearRampToValueAtTime(0.06, first + 2);
      sub.gain.setTargetAtTime(0, L, 0.15);
      sub.connect(bus);
      const so = ctx.createOscillator();
      so.frequency.value = hz(26);
      so.connect(sub);
      so.start(first);
      so.stop(L + 1);
      let t = first;
      while (t < L - 1.2) {
        const quietBefore = mid.some((c) => t > c - 0.45 && t < c);
        if (!quietBefore) k.grain(t, 74 + DORIAN[Math.floor(r() * 7)] + (r() < 0.3 ? 12 : 0), 0.03 + r() * 0.09, 0.05 + r() * 0.05, r() < 0.4);
        t += (0.05 + r() * 0.5) * (1.3 - pace);
      }
      for (const s of fragments(inp, r, 0.5, 0.25 + coupling * 0.5)) k.fm(s.t, 74 + DORIAN[s.layer % 7], 0.25 + (s.len / maxLen) * 1.2, 0.05);
      for (const c of conv) {
        const n = c === L ? 8 : 4 + Math.round(leg * 4);
        for (let i = 0; i < n; i++) {
          const tt = c === L ? c - (n - 1 - i) * 0.125 : c + i * 0.125;
          k.grain(tt, 62 + [0, 7, 12, 10, 7, 3, 0, 12][i % 8], 0.08, 0.1);
          if (i % 4 === 0) k.kick(tt, 0.25);
        }
      }
      break;
    }
    case "felt-circuit": {
      k.air(first, L, 0.004);
      const chord = [50, 57, 62, 64, 69];
      const rate = 0.18 - pace * 0.06;
      let t = first;
      let i = 0;
      while (t < L - 1.2) {
        const busy = inp.strokes.filter((s) => Math.abs(s.t - t) < 0.5).length;
        if (r() < 0.25 + Math.min(0.6, busy * 0.08 * (0.5 + coupling))) k.synth(t, chord[i % chord.length] + 12, rate * 0.9, 0.035, 900 + 1800 * (t / L));
        if (t > L * 0.4 && i % 8 === 0) k.kick(t, 0.12);
        t += rate * (r() < 0.15 ? 2 : 1);
        i++;
      }
      for (const s of fragments(inp, r, 1.1 - pace * 0.5, 0.5)) k.felt(s.t, 62 + DORIAN[Math.floor(r() * 7)], 0.8 + 3 * Math.pow(s.len / maxLen, 0.6), 0.07);
      const phrase = [69, 67, 65, 64, 62].slice(5 - Math.min(5, phraseLen));
      for (const c of mid) phrase.forEach((m, j) => { k.felt(c + j * rate * 2, m, 2, 0.1); k.synth(c + j * rate * 2, m + 12, rate * 1.8, 0.04, 2400); });
      ending(phrase, (tt, m) => { k.felt(tt, m, 3, 0.11); k.synth(tt, m + 12, beat, 0.04, 2600); });
      k.felt(L, 38, 4, 0.08);
      break;
    }
    case "late-room": {
      const swing = 0.68 - pace * 0.18;
      const chords = [[50, 57, 60, 65], [55, 62, 65, 71], [52, 59, 62, 67], [57, 64, 67, 73]];
      let ci = 0;
      let lastLayer = inp.strokes[0]?.layer ?? 0;
      let t = first;
      let n = 0;
      while (t < L - 6 * swing) {
        const near = inp.strokes.find((s) => Math.abs(s.t - t) < swing / 2);
        if (near && near.layer !== lastLayer) { ci++; lastLayer = near.layer; }
        const ch = chords[ci % chords.length];
        if (n % 4 === 0 && r() < 0.8) k.bass(t, ch[0] - 12, swing * 1.8, 0.16);
        else if (r() < 0.25) k.bass(t, ch[0] - 12 + [7, 5, 3][Math.floor(r() * 3)], swing, 0.1);
        if (r() < 0.12 + coupling * 0.2) k.felt(t + (n % 2 ? swing * 0.33 : 0), ch[1 + Math.floor(r() * 3)] + 12, 1.4, 0.06);
        if (n % 2 === 1 && r() < 0.5) k.brush(t + swing * 0.33, 0.04);
        t += swing;
        n++;
      }
      const cad = [[52, 59, 62, 66], [57, 61, 64, 67], [50, 57, 61, 64, 66]]; // ii V I in D
      for (const c of mid) cad[0].forEach((m) => k.felt(c, m + 12, 2, 0.05));
      cad.forEach((ch, j) => {
        const tt = L - (cad.length - 1 - j) * swing * 2;
        ch.forEach((m, q) => k.felt(tt + q * 0.03, m + 12, j === 2 ? 4 : 1.6, 0.07));
        k.bass(tt, ch[0] - 12, j === 2 ? 3.5 : swing * 2, 0.18);
      });
      break;
    }
    default: {
      k.pad([38, 45, 52, 57], first, L, 0.05, mid);
      k.air(first, L, 0.006);
      for (const s of fragments(inp, r, 1.4 - pace, 0.45 + coupling * 0.3)) {
        const oct = r() < 0.6 ? 62 : r() < 0.5 ? 74 : 50;
        k.felt(s.t, oct + DORIAN[Math.floor(r() * 7)], 0.6 + 3.2 * Math.pow(s.len / maxLen, 0.6), 0.05 + r() * 0.05);
      }
      const phrase = [69, 65, 64, 62];
      mid.forEach((c, i) => phrase.slice(0, Math.min(4, phraseLen - 1 + (i % 2))).forEach((m, j) => k.felt(c + j * beat, m, 2.6, 0.1)));
      ending(phrase.slice(4 - Math.min(4, phraseLen)), (t, m) => k.felt(t, m, 3, 0.11));
      k.felt(L, 38, 4.5, 0.08);
      k.felt(L, 50, 4.5, 0.05);
    }
  }
  // one soft first sound with the first mark, so the music never starts abruptly
  k.felt(first, 62, 2.2, 0.04);

  const buf = await ctx.startRendering();
  let peak = 0, sum = 0, cnt = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sum += v * v; cnt++; }
  }
  const rms = Math.sqrt(sum / Math.max(1, cnt));
  const gain = Math.min(Math.pow(10, -16 / 20) / Math.max(rms, 1e-6), Math.pow(10, -1 / 20) / Math.max(peak, 1e-6));
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] *= gain;
  }
  return buf;
}
