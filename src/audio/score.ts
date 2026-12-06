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
  { id: "glass-seam", name: "Glass Seam", sub: "cold · digital tones, clicks, a line that keeps mutating" },
  { id: "inside-out", name: "Inside Out", sub: "between · sparks, arcing, relays, tuned taps" },
  { id: "raw-hem", name: "Raw Hem", sub: "warm · crunched noise, clipped thumps, snaps, no melody" },
];
const TECH = new Set(["glass-seam", "inside-out", "raw-hem"]);

const SR = 48000;
const DORIAN = [0, 2, 3, 5, 7, 9, 10];
const hz = (m: number) => 440 * Math.pow(2, (m - 69) / 12);

/** Short transients written straight into a stereo sample buffer: far cheaper than audio nodes for thousands of clicks. */
class Tape {
  L: Float32Array;
  R: Float32Array;
  used = false;
  constructor(n: number) { this.L = new Float32Array(n); this.R = new Float32Array(n); }
  /** noise burst through a band-pass (0 dB peak), linear attack then exponential decay */
  burst(t: number, vel: number, freq: number, q: number, decay: number, pan: number, r: () => number) {
    const i0 = Math.max(0, Math.round(t * SR)), n = Math.min(this.L.length - i0, Math.ceil(decay * SR));
    if (n <= 0) return;
    const w0 = (2 * Math.PI * Math.min(freq, SR * 0.45)) / SR, alpha = Math.sin(w0) / (2 * q), a0 = 1 + alpha;
    const b0 = alpha / a0, b2 = -alpha / a0, a1 = (-2 * Math.cos(w0)) / a0, a2 = (1 - alpha) / a0;
    const p = (Math.max(-1, Math.min(1, pan)) + 1) * Math.PI / 4, gl = Math.cos(p) * vel, gr = Math.sin(p) * vel;
    const att = Math.max(1, Math.round(0.0006 * SR)), k = Math.log(0.0005) / Math.max(1, n - att);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) {
      const x = r() * 2 - 1;
      const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2;
      x2 = x1; x1 = x; y2 = y1; y1 = y;
      const e = i < att ? i / att : Math.exp(k * (i - att));
      this.L[i0 + i] += y * e * gl;
      this.R[i0 + i] += y * e * gr;
    }
    this.used = true;
  }
  /** decaying sines (struck objects); glide: start frequency multiplier falling to 1 over glideTime */
  partials(t: number, freqs: number[], amps: number[], decays: number[], pan: number, attack = 0.001, glide = 1, glideTime = 0.01) {
    const i0 = Math.max(0, Math.round(t * SR));
    const p = (Math.max(-1, Math.min(1, pan)) + 1) * Math.PI / 4, gl = Math.cos(p), gr = Math.sin(p);
    const att = Math.max(1, Math.round(attack * SR)), gT = Math.max(1, glideTime * SR);
    freqs.forEach((f, j) => {
      if (f > SR * 0.45 || amps[j] <= 0) return;
      const n = Math.min(this.L.length - i0, Math.ceil(decays[j] * SR));
      const k = Math.log(0.0005) / Math.max(1, n - att);
      let ph = 0;
      for (let i = 0; i < n; i++) {
        const fm = glide === 1 ? f : f * (1 + (glide - 1) * Math.max(0, 1 - i / gT));
        ph += (2 * Math.PI * fm) / SR;
        const e = (i < att ? i / att : Math.exp(k * (i - att))) * amps[j];
        const v = Math.sin(ph) * e;
        this.L[i0 + i] += v * gl;
        this.R[i0 + i] += v * gr;
      }
    });
    this.used = true;
  }
}

// electronic primitives, written into the tape (all short, discrete events)
interface Tape {
  spark(t: number, vel: number, pan: number, r: () => number): void;
  arc(t: number, dur: number, vel: number, pan: number, r: () => number, buzzHz?: number): void;
  buzz(t: number, dur: number, f: number, vel: number, pan: number, levels?: number): void;
  data(t: number, dur: number, hold: number, vel: number, pan: number, r: () => number): void;
  blip(t: number, f: number, dur: number, vel: number, pan: number, o?: { square?: boolean; levels?: number; from?: number; decay?: boolean }): void;
  relay(t: number, vel: number, pan: number, r: () => number): void;
  grit(t: number, dur: number, hold: number, drive: number, vel: number, pan: number, r: () => number, cutoff?: number): void;
  slam(t: number, f0: number, f1: number, dur: number, drive: number, vel: number, pan: number): void;
  pulse(t: number, f: number, dur: number, width: number, drive: number, vel: number, pan: number): void;
  snap(t: number, vel: number, pan: number, r: () => number): void;
}
const shape = (x: number, drive: number) => Math.tanh(x * drive) / Math.tanh(drive);
/** write with a hard gate: near-instant attack, abrupt stop (no tail) */
function gate(i: number, n: number) {
  const a = 0.00015 * SR, b = 0.0008 * SR;
  return Math.min(1, i / a, (n - i) / b);
}
Tape.prototype.grit = function (this: Tape, t, dur, hold, drive, vel, pan, r, cutoff = 4000) {
  const i0 = Math.max(0, Math.round(t * SR)), n = Math.min(this.L.length - i0, Math.round(dur * SR));
  const [gl, gr] = panGains(pan);
  const k = 1 - Math.exp((-2 * Math.PI * cutoff) / SR);
  let v = 0, y = 0;
  const h = Math.max(1, Math.round(hold));
  for (let i = 0; i < n; i++) {
    if (i % h === 0) v = r() * 2 - 1;
    y += k * (v - y);
    const o = shape(y * 1.6, drive) * vel * gate(i, n);
    this.L[i0 + i] += o * gl;
    this.R[i0 + i] += o * gr;
  }
  this.used = true;
};
Tape.prototype.slam = function (this: Tape, t, f0, f1, dur, drive, vel, pan) {
  const i0 = Math.max(0, Math.round(t * SR)), n = Math.min(this.L.length - i0, Math.round(dur * SR));
  const [gl, gr] = panGains(pan);
  const sweep = Math.round(0.03 * SR);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    ph += (2 * Math.PI * f0 * Math.pow(f1 / f0, Math.min(1, i / sweep))) / SR;
    const o = shape(Math.sin(ph) * (1 - (0.5 * i) / n), drive) * vel * gate(i, n);
    this.L[i0 + i] += o * gl;
    this.R[i0 + i] += o * gr;
  }
  this.used = true;
};
Tape.prototype.pulse = function (this: Tape, t, f, dur, width, drive, vel, pan) {
  const i0 = Math.max(0, Math.round(t * SR)), n = Math.min(this.L.length - i0, Math.round(dur * SR));
  const [gl, gr] = panGains(pan);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    ph += (f * (1 - (0.15 * i) / n)) / SR;
    const o = shape((ph % 1 < width ? 1 : -1) * 0.7, drive) * vel * gate(i, n);
    this.L[i0 + i] += o * gl;
    this.R[i0 + i] += o * gr;
  }
  this.used = true;
};
Tape.prototype.snap = function (this: Tape, t, vel, pan, r) {
  const i0 = Math.max(0, Math.round(t * SR));
  const [gl, gr] = panGains(pan);
  const n = 2 + Math.floor(r() * 5);
  for (let i = 0; i < n + 2 && i0 + i < this.L.length; i++) {
    const o = (i < n ? (i % 2 ? -1 : 1) : -0.5) * vel * (1 - i / (n + 3));
    this.L[i0 + i] += o * gl;
    this.R[i0 + i] += o * gr;
  }
  this.used = true;
};
Tape.prototype.spark = function (this: Tape, t, vel, pan, r) {
  const i0 = Math.max(0, Math.round(t * SR)), nd = Math.round((0.008 + r() * 0.018) * SR), n = Math.min(this.L.length - i0, nd);
  const [gl, gr] = panGains(pan);
  const f0 = 2500 + r() * 6000, f1 = 110 + r() * 120;
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const u = i / nd;
    ph += (2 * Math.PI * f0 * Math.pow(f1 / f0, u)) / SR;
    let v = Math.sin(ph) * Math.exp(-6.5 * u) * vel;
    if (i < 4) v += (r() * 2 - 1) * vel * 1.4; // the crack itself
    this.L[i0 + i] += v * gl;
    this.R[i0 + i] += v * gr;
  }
  this.used = true;
};
Tape.prototype.arc = function (this: Tape, t, dur, vel, pan, r, buzzHz = 0) {
  const i0 = Math.max(0, Math.round(t * SR)), n = Math.min(this.L.length - i0, Math.round(dur * SR));
  const [gl, gr] = panGains(pan);
  let flick = 1, next = 0, sign = 1;
  const rate = 900 + r() * 2400;
  for (let i = 0; i < n; i++) {
    if (i >= next) { flick = r() < 0.3 ? 0 : 0.3 + r() * 0.7; next = i + Math.round((0.002 + r() * 0.012) * SR); }
    let v = 0;
    if (flick && r() < rate / SR) { v = (0.25 + r() * 0.75) * flick * vel * (sign = -sign); }
    if (buzzHz && flick > 0.5) v += (Math.sin((2 * Math.PI * buzzHz * i) / SR) > 0 ? 1 : -1) * vel * 0.12 * flick;
    if (v) { this.L[i0 + i] += v * gl; this.R[i0 + i] += v * gr; }
  }
  this.used = true;
};
Tape.prototype.buzz = function (this: Tape, t, dur, f, vel, pan, levels = 0) {
  const i0 = Math.max(0, Math.round(t * SR)), n = Math.min(this.L.length - i0, Math.round(dur * SR));
  const [gl, gr] = panGains(pan);
  const edge = Math.round(0.0005 * SR);
  for (let i = 0; i < n; i++) {
    const ph = (f * i) / SR;
    let v = (ph % 1) * 2 - 1; // saw: mains-like hum
    if (levels) v = Math.round(v * levels) / levels;
    v *= vel * Math.min(1, i / edge, (n - i) / edge);
    this.L[i0 + i] += v * gl;
    this.R[i0 + i] += v * gr;
  }
  this.used = true;
};
Tape.prototype.data = function (this: Tape, t, dur, hold, vel, pan, r) {
  const i0 = Math.max(0, Math.round(t * SR)), n = Math.min(this.L.length - i0, Math.round(dur * SR));
  const [gl, gr] = panGains(pan);
  const edge = Math.round(0.0008 * SR);
  let v = 0, h = Math.max(1, Math.round(hold));
  for (let i = 0; i < n; i++) {
    if (i % h === 0) { v = r() * 2 - 1; if (r() < 0.02) h = Math.max(1, Math.round(hold * (0.3 + r() * 2))); }
    const e = vel * Math.min(1, i / edge, (n - i) / edge);
    this.L[i0 + i] += v * e * gl;
    this.R[i0 + i] += v * e * gr;
  }
  this.used = true;
};
Tape.prototype.blip = function (this: Tape, t, f, dur, vel, pan, o = {}) {
  const i0 = Math.max(0, Math.round(t * SR)), n = Math.min(this.L.length - i0, Math.round(dur * SR));
  const [gl, gr] = panGains(pan);
  const att = Math.round(0.0004 * SR), rel = Math.round(0.003 * SR), gT = Math.round(0.008 * SR);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const fm = o.from && i < gT ? f * Math.pow(o.from, 1 - i / gT) : f;
    ph += (2 * Math.PI * fm) / SR;
    let v = Math.sin(ph);
    if (o.square) v = v > 0 ? 0.6 : -0.6;
    if (o.levels) v = Math.round(v * o.levels) / o.levels;
    const e = o.decay ? Math.exp((-5 * i) / n) : Math.min(1, i / att, (n - i) / rel);
    v *= vel * e;
    this.L[i0 + i] += v * gl;
    this.R[i0 + i] += v * gr;
  }
  this.used = true;
};
Tape.prototype.relay = function (this: Tape, t, vel, pan, r) {
  this.burst(t, vel, 2500 + r() * 2500, 6, 0.004, pan, r);
  this.burst(t + 0.007 + r() * 0.014, vel * 0.55, 1100 + r() * 1600, 4, 0.006, pan, r);
};
function panGains(pan: number): [number, number] {
  const p = (Math.max(-1, Math.min(1, pan)) + 1) * Math.PI / 4;
  return [Math.cos(p), Math.sin(p)];
}

class Kit {
  private nb: AudioBuffer | null = null;
  tape?: Tape;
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

  // ---------------- technical kit: clicks, interference, struck objects
  private dest(pan = 0): AudioNode {
    if (!pan) return this.out;
    const p = this.ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(this.out);
    return p;
  }
  private noiseAt(t: number, dur: number, dest: AudioNode) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf();
    src.connect(dest);
    src.start(Math.max(0, t), this.r() * 1.5);
    src.stop(t + dur + 0.02);
  }
  /** a few milliseconds of filtered noise: tick, crack, tap */
  click(t: number, vel: number, freq = 3000, pan = 0, decay = 0.006, q = 1.4) {
    if (this.tape) { this.tape.burst(t, vel, freq, q, decay, pan, this.r); return; }
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = freq;
    bp.Q.value = q;
    const g = this.env(t, vel, 0.0006, decay);
    bp.connect(g).connect(this.dest(pan));
    this.noiseAt(t, decay + 0.01, bp);
  }
  /** clicks that speed up or slow down: a stutter */
  ratchet(t: number, n: number, gap0: number, gap1: number, freq: number, vel: number, pan = 0) {
    let tt = t;
    for (let i = 0; i < n; i++) {
      this.click(tt, vel * (0.6 + 0.4 * (1 - i / n)), freq * (1 + (this.r() - 0.5) * 0.1), pan, 0.004);
      tt += gap0 + (gap1 - gap0) * (i / Math.max(1, n - 1));
    }
  }
  /** cold glass tone; beat > 0 adds a detuned twin that beats against it */
  glass(t: number, m: number, dur: number, vel: number, pan = 0, beat = 0) {
    const f = hz(m);
    const d = this.dest(pan);
    const g = this.env(t, vel, 0.002, dur);
    g.connect(d);
    this.osc("sine", f, t, dur, g, 1);
    this.osc("sine", f * 2.756, t, dur * 0.4, g, 0.18);
    if (beat) this.osc("sine", f + beat, t, dur, g, 0.8);
    this.click(t, vel * 0.6, Math.min(9000, f * 4), pan, 0.003);
  }
  /** struck metal: inharmonic partials of a bar or plate, each with its own decay */
  metal(t: number, f: number, vel: number, decay = 1.2, pan = 0, bright = 1) {
    const ratios = [1, 2.756, 5.404, 8.933, 13.344];
    if (this.tape) {
      this.tape.partials(t, ratios.map((k) => f * k * (1 + (this.r() - 0.5) * 0.004)), [1, 0.55, 0.35, 0.2, 0.12].map((a, i) => vel * a * Math.pow(bright, i)), ratios.map((_, i) => decay / (1 + i * 0.7)), pan);
      this.click(t, vel * 0.5, Math.min(8000, f * 6), pan, 0.004);
      return;
    }
    const d = this.dest(pan);
    ratios.forEach((k, i) => {
      if (f * k > 16000) return;
      const g = this.env(t, vel * [1, 0.55, 0.35, 0.2, 0.12][i] * Math.pow(bright, i), 0.001, decay / (1 + i * 0.7));
      g.connect(d);
      this.osc("sine", f * k * (1 + (this.r() - 0.5) * 0.004), t, decay, g, 1);
    });
    this.click(t, vel * 0.5, Math.min(8000, f * 6), pan, 0.004);
  }
  /** wood tap: pitch drop and a dry knock */
  wood(t: number, f: number, vel: number, pan = 0) {
    if (this.tape) {
      this.tape.partials(t, [f], [vel], [0.07 + 30 / f], pan, 0.001, 1.6, 0.012);
      this.click(t, vel * 0.7, f * 2.6, pan, 0.02, 3);
      return;
    }
    const d = this.dest(pan);
    const g = this.env(t, vel, 0.001, 0.07 + 30 / f);
    g.connect(d);
    const o = this.osc("sine", f * 1.6, t, 0.25, g, 1);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.012);
    this.click(t, vel * 0.7, f * 2.6, pan, 0.02, 3);
  }
  /** body thud, felt more than heard */
  thud(t: number, vel: number, pan = 0) {
    if (this.tape) {
      this.tape.partials(t, [46], [vel], [0.28], pan, 0.002, 95 / 46, 0.09);
      this.click(t, vel * 0.5, 160, pan, 0.06, 0.7);
      return;
    }
    const d = this.dest(pan);
    const g = this.env(t, vel, 0.002, 0.28);
    g.connect(d);
    const o = this.osc("sine", 95, t, 0.3, g, 1);
    o.frequency.exponentialRampToValueAtTime(46, t + 0.09);
    const lp = this.lowpass(240);
    const ng = this.env(t, vel * 0.5, 0.001, 0.06);
    lp.connect(ng).connect(d);
    this.noiseAt(t, 0.08, lp);
  }
  /** paper / crackle burst: a cluster of tiny cracks */
  paper(t: number, dur: number, vel: number, pan = 0, freq = 3500) {
    const n = 6 + Math.floor(this.r() * 22 * Math.min(1.5, dur * 3));
    for (let i = 0; i < n; i++) this.click(t + Math.pow(this.r(), 1.6) * dur, vel * (0.3 + this.r() * 0.7), freq * (0.6 + this.r() * 0.9), pan + (this.r() - 0.5) * 0.15, 0.002 + this.r() * 0.004);
  }
  /** creak: a narrow resonance dragged slowly through noise */
  creak(t: number, dur: number, vel: number, pan = 0, f0 = 420) {
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 22;
    const steps = Math.max(4, Math.floor(dur * 14));
    const curve = new Float32Array(steps);
    let f = f0;
    for (let i = 0; i < steps; i++) { f *= 1 + (this.r() - 0.48) * 0.08; curve[i] = f; }
    bp.frequency.setValueCurveAtTime(curve, Math.max(0, t), dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, Math.max(0, t));
    for (let i = 0; i < steps; i++) g.gain.linearRampToValueAtTime(vel * (0.3 + this.r() * 0.7) * 4, t + (dur * (i + 1)) / steps);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.05);
    bp.connect(g).connect(this.dest(pan));
    this.noiseAt(t, dur + 0.1, bp);
  }
  /** cloth or stone rub: a slow broad swell of noise */
  rub(t: number, dur: number, vel: number, pan = 0, freq = 900) {
    const bp = this.ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.Q.value = 1.2;
    bp.frequency.setValueAtTime(freq, Math.max(0, t));
    bp.frequency.linearRampToValueAtTime(freq * (0.7 + this.r() * 0.6), t + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, Math.max(0, t));
    g.gain.linearRampToValueAtTime(vel, t + dur * 0.55);
    g.gain.linearRampToValueAtTime(0, t + dur);
    bp.connect(g).connect(this.dest(pan));
    this.noiseAt(t, dur + 0.05, bp);
  }
  /** interference: two close sines beating against each other */
  interference(t: number, dur: number, f: number, beat: number, level: number, pan = 0) {
    const d = this.dest(pan);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0, Math.max(0, t));
    g.gain.linearRampToValueAtTime(level, t + Math.min(0.6, dur * 0.3));
    g.gain.setTargetAtTime(0, t + dur * 0.75, dur * 0.12);
    g.connect(d);
    this.osc("sine", f, t, dur + 0.5, g, 0.5);
    this.osc("sine", f + beat, t, dur + 0.5, g, 0.5);
  }
  /** a bed of crackle from t0 to t1 (vinyl, dust, static); cutoff sets how warm it is */
  crackle(t0: number, t1: number, rate: number, level: number, cutoff: number) {
    const len = Math.max(0.1, t1 - t0);
    const n = Math.ceil(len * SR);
    const buf = this.ctx.createBuffer(1, n, SR);
    const d = buf.getChannelData(0);
    let i = 0;
    while (i < n) {
      i += Math.floor((-Math.log(1 - this.r()) / rate) * SR) + 1;
      const a = (this.r() < 0.1 ? 1 : 0.25) * (this.r() < 0.5 ? 1 : -1) * (0.3 + this.r() * 0.7);
      for (let j = 0; j < 24 && i + j < n; j++) d[i + j] += a * Math.exp(-j / 3) * (this.r() * 2 - 1);
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const lp = this.lowpass(cutoff, 0.5);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(level, Math.max(0, t0));
    g.gain.setTargetAtTime(0, t1, 0.08);
    src.connect(lp).connect(g).connect(this.out);
    src.start(Math.max(0, t0));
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

/** Organically distributed events: a Poisson stream whose rate follows the drawing, each event
 * setting off a few more close by (clusters, like rain on objects), and some deliberate silences. */
/** Intensity 0..1: each stretch between meeting points builds from sparse to dense, drops after
 * the meeting point, and the whole piece grows. This is what turns single noises into a soundscape. */
function intensity(inp: ScoreInput, first: number) {
  const cs = [...inp.convergence].sort((a, b) => a - b);
  return (t: number) => {
    let a = first, b = inp.length;
    for (const c of cs) { if (c > t) { b = c; break; } a = c; }
    const u = Math.max(0, Math.min(1, (t - a) / Math.max(0.5, b - a)));
    return Math.max(0.06, (0.12 + 0.88 * Math.pow(u, 1.7)) * (0.55 + 0.45 * (t / inp.length)));
  };
}

function clusters(inp: ScoreInput, r: () => number, from: number, to: number, base: number, coupling: number, branch: number, I: (t: number) => number = () => 1) {
  const out: { t: number; pan: number; depth: number; size: number }[] = [];
  const density = (t: number) => inp.strokes.filter((s) => Math.abs(s.t - t) < 0.6).length;
  let t = from;
  while (t < to) {
    const rate = base * I(t) * (0.4 + Math.min(3, density(t) * 0.25 * (0.4 + coupling * 1.4)));
    t += -Math.log(1 - r()) / Math.max(0.2, rate);
    if (t >= to) break;
    if (r() < 0.035) { t += 0.6 + r() * 1.2; continue; } // a hole
    const pan = (r() - 0.5) * 1.6;
    const size = r();
    out.push({ t, pan, depth: 0, size });
    let n = 0;
    let ct = t;
    while (r() < branch * (0.55 + 0.6 * I(t)) && n < 7) {
      ct += 0.02 + Math.pow(r(), 2) * 0.28;
      if (ct >= to) break;
      out.push({ t: ct, pan: Math.max(-1, Math.min(1, pan + (r() - 0.5) * 0.35)), depth: n + 1, size: size * (0.5 + r() * 0.6) });
      n++;
    }
  }
  return out.sort((a, b) => a.t - b.t);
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
  // colour: cold themes are bright and dry, warm ones soft, close and a little saturated
  const colour = ctx.createBiquadFilter();
  colour.type = "lowpass";
  colour.frequency.value = 20000;
  if (inp.theme === "glass-seam") { colour.type = "highshelf"; colour.frequency.value = 3500; colour.gain.value = 5; wet.gain.value = 0.16; }
  else if (inp.theme === "inside-out") { colour.frequency.value = 3200; colour.Q.value = 0.6; wet.gain.value = 0.2; }
  else if (inp.theme === "raw-hem") { colour.frequency.value = 6500; colour.Q.value = 0.5; wet.gain.value = 0.06; dry.gain.value = 0.95; }
  if (inp.theme === "glass-seam") {
    // no body: everything below the glass is taken away
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 180;
    bus.connect(hp).connect(colour);
  } else if (inp.theme === "raw-hem") {
    const sat = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) { const x = (i / 511.5) - 1; curve[i] = Math.tanh(x * 2.6) / Math.tanh(2.6); }
    sat.curve = curve;
    bus.connect(sat).connect(colour);
  } else bus.connect(colour);
  colour.connect(dry);
  colour.connect(verb);
  const k = new Kit(ctx, bus, r);
  const tape = new Tape(ctx.length);
  k.tape = tape;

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
    case "glass-seam": {
      // cold, slightly melodic: short hard-edged tones, a cell rewritten every section; legible only at meeting points.
      // No beds: only events, thickening and thinning with the intensity curve.
      const tp = k.tape!;
      const I = intensity(inp, first);
      let cell = [76, 83, 86].map((m) => m + Math.floor(r() * 3) - 1);
      const step0 = 0.15 - pace * 0.05;
      const marks = [...new Set([first, ...mid, ...Array.from({ length: Math.floor(L / 4.5) }, (_, i) => first + (i + 1) * 4.5)])].filter((x) => x < L - 1).sort((a, b) => a - b);
      const clamp = (m: number) => (m < 70 ? m + 12 : m > 96 ? m - 12 : m);
      for (let si = 0; si < marks.length; si++) {
        const s0 = marks[si], s1 = si + 1 < marks.length ? marks[si + 1] : L - beat * (phraseLen + 1);
        const legible = mid.some((c) => Math.abs(c - s0) < 0.05);
        const ke = 3 + Math.floor(r() * 4), ne = 7 + Math.floor(r() * 6), rot = Math.floor(r() * ne);
        const accel = (r() - 0.5) * 0.7;
        const step = step0 * (1 + 0.35 * Math.sin(Math.PI * 2 * ((s0 / L) * 1.3 + r() * 0.2)));
        const panBase = (r() - 0.5) * 1.2;
        let t = s0, i = 0, ni = 0;
        while (t < s1) {
          const it = I(t);
          const quietBefore = mid.some((c) => t > c - 0.4 && t < c);
          const on = (((i + rot) * ke) % ne) < ke;
          if (!quietBefore && on && (legible || r() < 0.3 + 0.7 * it)) {
            const m = cell[ni % cell.length], f = hz(m), pn = legible ? 0 : panBase + (ni % 2 ? 0.3 : -0.3);
            const v = legible ? 0.16 : 0.07 + 0.1 * it;
            const x = r();
            if (legible) tp.blip(t, f, 0.22, v, 0, { decay: true });
            else if (x < 0.16 + 0.2 * it) tp.burst(t, 0.14 + 0.1 * it, 5000 + r() * 5000, 1.2, 0.002, pn, r); // a hole: only the edge of the note
            else if (x < 0.3) for (let q = 0; q < 3 + Math.floor(it * 5); q++) tp.blip(t + q * (0.018 + r() * 0.012), f, 0.012, v * (1 - q * 0.1), pn); // stutter
            else if (x < 0.45) tp.blip(t, f, 0.03 + r() * 0.05, v * 0.8, pn, { square: true, levels: 3 + Math.floor(r() * 5) }); // coarse digital tone
            else tp.blip(t, f, 0.03 + r() * 0.07, v, pn, { from: r() < 0.3 ? Math.pow(2, (r() < 0.5 ? 7 : -12) / 12) : 0 });
            ni++;
          }
          if (!quietBefore && r() < it * (0.35 + coupling * 0.25 * Math.min(3, inp.strokes.filter((x) => Math.abs(x.t - t) < 0.3).length))) {
            const y = r();
            if (y < 0.6) tp.burst(t + step * 0.5, 0.05 + 0.1 * it, 4000 + r() * 7000, 1.5, 0.0015, (r() - 0.5) * 1.8, r);
            else if (y < 0.85) tp.data(t + step * 0.5, 0.008 + r() * 0.03 * it, 2 + r() * 10, 0.03 + 0.05 * it, (r() - 0.5) * 1.6, r);
            else tp.spark(t + step * 0.5, 0.05 + 0.08 * it, (r() - 0.5) * 1.6, r);
          }
          if (!legible && !quietBefore && r() < 0.01 + 0.05 * it) tp.blip(t, hz(cell[0] - 12), 0.025, 0.1 * it, panBase, { square: true, levels: 4 });
          t += legible ? step0 * 2 : step * (1 + accel * ((t - s0) / Math.max(0.1, s1 - s0)));
          i++;
        }
        // progress: every section rewrites the cell
        const op = Math.floor(r() * 6);
        if (op === 0) cell = cell.map((m) => clamp(m + [1, 2, 5, 7, -2, -5][Math.floor(r() * 6)]));
        else if (op === 1) cell = [...cell.slice(1), cell[0]];
        else if (op === 2 && cell.length < 7) cell = [...cell, clamp(cell[cell.length - 1] + [3, 4, 6, 11][Math.floor(r() * 4)])];
        else if (op === 3 && cell.length > 3) cell = cell.filter((_, j) => j !== Math.floor(r() * cell.length));
        else if (op === 4) cell = cell.map((m) => clamp(2 * cell[0] - m));
        else cell = cell.map((m, j) => (j % 2 ? clamp(m + 1) : m));
      }
      // long strokes: a train of pulses that slows to a stop, its length from the stroke
      for (const st of fragments(inp, r, 1.0, 0.3 + coupling * 0.35)) {
        const n = 3 + Math.round(10 * Math.pow(st.len / maxLen, 0.7));
        let tt = st.t, g = 0.03;
        const f = hz(cell[st.layer % cell.length] - 12), pn = (r() - 0.5) * 1.4;
        for (let q = 0; q < n && tt < L - 0.5; q++, g *= 1.18) { tp.blip(tt, f, 0.01, 0.05 * I(tt) + 0.02, pn); tt += g; }
      }
      ending([...cell.slice(0, Math.min(cell.length, phraseLen)), cell[0]], (t, m) => tp.blip(t, hz(m), 0.35, 0.16, 0, { decay: true }));
      tp.burst(L, 0.25, 7000, 1.2, 0.002, 0, r);
      break;
    }
    case "inside-out": {
      // between: electric cracking and tapping. Sparks, arcing, relays, hum bursts, raw data; small tuned taps
      // hint at a figure that surfaces later. Only events, building with the intensity curve.
      const tp = k.tape!;
      const I = intensity(inp, first);
      const root = 69, scale = [0, 1, 5, 7, 8];
      const motif = [0, 1, 2].map(() => root + 12 + scale[Math.floor(r() * 5)]);
      let mi = 0;
      for (const e of clusters(inp, r, first, L - 0.6, 2.6 + pace * 3.5, coupling, 0.6, I)) {
        if (mid.some((c) => e.t > c - 0.45 && e.t < c + 0.05)) continue;
        const it = I(e.t), x = r(), v = (0.06 + e.size * 0.12) * (0.45 + 0.55 * it);
        if (x < 0.24) tp.spark(e.t, v * 1.3, e.pan, r);
        else if (x < 0.36) tp.arc(e.t, 0.02 + r() * (0.08 + 0.35 * it), v * 1.1, e.pan, r, r() < 0.35 ? [50, 100, 150][Math.floor(r() * 3)] : 0);
        else if (x < 0.52) tp.relay(e.t, v * 1.2, e.pan, r);
        else if (x < 0.78) {
          // tuned tap: random at first, the figure more and more often
          const m = r() < (e.t / L) * 0.75 ? motif[mi++ % 3] : root + scale[Math.floor(r() * 5)] + 12 * Math.floor(r() * 2);
          tp.partials(e.t, [hz(m)], [v * 0.9], [0.01 + r() * 0.02], e.pan);
          tp.burst(e.t, v * 0.5, hz(m) * 3, 3, 0.002, e.pan, r);
        } else if (x < 0.88) tp.buzz(e.t, 0.015 + r() * 0.07 * (0.5 + it), [50, 100, 150][Math.floor(r() * 3)], v * 0.6, e.pan, r() < 0.5 ? 6 : 0);
        else tp.data(e.t, 0.006 + r() * 0.05 * it, 1 + r() * 14, v * 0.7, e.pan, r);
      }
      // long strokes: a run of arcing whose length follows the stroke (capped, never a bed)
      for (const st of fragments(inp, r, 1.6, 0.25 + coupling * 0.3)) tp.arc(st.t, Math.min(0.6, 0.08 + 0.5 * Math.pow(st.len / maxLen, 0.8)), 0.08 * (0.5 + I(st.t)), (r() - 0.5) * 1.4, r, 100);
      const meet = (c: number, final: boolean) => {
        motif.forEach((m, j) => { tp.partials(c + j * beat * 0.6, [hz(m)], [0.16], [0.04], (j - 1) * 0.4); tp.relay(c + j * beat * 0.6, 0.1, (j - 1) * 0.4, r); });
        tp.spark(c, 0.2, 0, r);
        if (final) tp.buzz(c, 0.12, 50, 0.1, 0, 5);
      };
      for (const c of mid) meet(c, false);
      ending(motif, (t, m) => { tp.partials(t, [hz(m)], [0.16], [0.05], 0); tp.relay(t, 0.1, 0, r); });
      meet(L, true);
      break;
    }
    case "raw-hem": {
      // warm, no melody, synthetic and rough: crunched noise, clipped thumps, buzz grains, snaps and jagged
      // stutters. Hard starts, abrupt stops, no tails; warmth from low-mid weight and saturation.
      const tp = k.tape!;
      const I = intensity(inp, first);
      // mostly very short cracks; a longer one only now and then
      const crackLen = (size: number) => (r() < 0.8 ? 0.003 + r() * 0.012 : 0.015 + size * 0.03);
      const hit = (t: number, v: number, pan: number, size: number) => {
        const x = r();
        if (x < 0.24) tp.grit(t, crackLen(size), 2 + r() * 24, 3 + r() * 6, v, pan, r, 1500 + r() * 4500);
        else if (x < 0.38) tp.slam(t, 110 + r() * 170, 36 + r() * 26, 0.022 + size * 0.035, 3 + r() * 7, v * 1.1, pan);
        else if (x < 0.48) tp.pulse(t, 55 + r() * 190, 0.006 + size * 0.018, 0.1 + r() * 0.4, 2 + r() * 4, v * 0.75, pan);
        else if (x < 0.6) { tp.snap(t, v * 1.4, pan, r); if (r() < 0.3) tp.snap(t + 0.005 + r() * 0.018, v * 0.8, pan, r); }
        else if (x < 0.67) {
          // jagged stutter: irregular gaps, uneven levels, no settling
          let tt = t;
          for (let q = 0, n = 3 + Math.floor(r() * 4); q < n; q++) { tp.grit(tt, 0.002 + r() * 0.005, 2 + r() * 14, 5, v * (0.5 + r() * 0.5), pan, r, 2500 + r() * 3000); tt += 0.008 + r() * 0.035; }
        }
        else if (x < 0.75) tp.grit(t, 0.002 + r() * 0.006, 1 + r() * 2, 2, v * 0.6, pan, r, 9000); // fizz
        else if (x < 0.82) for (let q = 0, n = 3 + Math.floor(r() * 4); q < n; q++) tp.snap(t + r() * 0.06, v * (0.25 + r() * 0.35), pan + (r() - 0.5) * 0.3, r); // dust
        else if (x < 0.89) tp.blip(t, 280 + r() * 700, 0.004 + r() * 0.006, v * 0.5, pan, { square: true, levels: 3 }); // low tick
        else if (x < 0.95) tp.slam(t, 900 + r() * 1400, 80 + r() * 120, 0.012 + r() * 0.02, 3, v * 0.6, pan); // pitch drop
        else { const f = 70 + r() * 140; tp.pulse(t, f, 0.02 + r() * 0.03, 0.3, 3, v * 0.5, pan - 0.2); tp.pulse(t, f * (1.03 + r() * 0.04), 0.02 + r() * 0.03, 0.3, 3, v * 0.5, pan + 0.2); } // beating pair
      };
      for (const e of clusters(inp, r, first, L - 0.5, 1.5 + pace * 2.2, coupling, 0.45, (t) => 0.25 + 0.6 * I(t))) {
        if (mid.some((c) => e.t > c - 0.5 && e.t < c + 0.8)) continue; // room around the slam
        hit(e.t, (0.06 + e.size * 0.1) * (0.5 + 0.5 * I(e.t)), e.pan, e.size);
      }
      // long strokes: an uneven grind whose length follows the stroke
      for (const st of fragments(inp, r, 1.6, 0.25 + coupling * 0.3)) {
        const end = Math.min(L - 0.4, st.t + Math.min(0.6, 0.1 + 0.5 * Math.pow(st.len / maxLen, 0.7)));
        const pn = (r() - 0.5) * 1.2;
        for (let tt = st.t; tt < end; tt += 0.016 + Math.pow(r(), 2) * 0.08) {
          const v = 0.055 * (0.5 + I(tt)) * (0.4 + r() * 0.8);
          if (r() < 0.7) tp.grit(tt, 0.003 + r() * 0.008, 4 + r() * 16, 4, v, pn + (r() - 0.5) * 0.2, r, 2200);
          else tp.pulse(tt, 50 + r() * 120, 0.015, 0.3, 3, v, pn);
        }
      }
      // meeting points: no tune, a hard synthetic slam, then a held breath
      const slam = (c: number, v: number) => {
        tp.slam(c, 210, 42, 0.14, 9, v * 1.6, 0);
        tp.grit(c, 0.025, 6, 6, v, -0.3, r, 3000);
        tp.grit(c + 0.004, 0.018, 11, 6, v * 0.8, 0.3, r, 2500);
        tp.snap(c, v * 1.8, 0, r);
        tp.pulse(c + 0.01, 62, 0.08, 0.3, 5, v * 0.6, 0);
      };
      for (const c of mid) slam(c, 0.14);
      slam(L, 0.17);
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
  if (inp.theme === "raw-hem") k.tape!.snap(first, 0.12, 0, r);
  else if (TECH.has(inp.theme)) k.click(first, 0.08, 3200, 0, 0.005);
  else k.felt(first, 62, 2.2, 0.04);

  if (tape.used) {
    const tb = ctx.createBuffer(2, ctx.length, SR);
    tb.copyToChannel(tape.L as Float32Array<ArrayBuffer>, 0);
    tb.copyToChannel(tape.R as Float32Array<ArrayBuffer>, 1);
    const src = ctx.createBufferSource();
    src.buffer = tb;
    src.connect(bus);
    src.start(0);
  }
  const buf = await ctx.startRendering();
  if (TECH.has(inp.theme)) {
    // clicks and knocks have sharp peaks: round them off (about 14 dB above the average) so the theme sits as loud as the others
    let s2 = 0, c2 = 0;
    for (let ch = 0; ch < buf.numberOfChannels; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < d.length; i++) { s2 += d[i] * d[i]; c2++; } }
    const lim = Math.sqrt(s2 / Math.max(1, c2)) * 3.5;
    if (lim > 0) for (let ch = 0; ch < buf.numberOfChannels; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < d.length; i++) { const v = d[i], a = Math.abs(v); if (a > lim) d[i] = Math.sign(v) * (lim + (a - lim) / (1 + (2 * (a - lim)) / lim)); }
    }
  }
  let peak = 0, sum = 0, cnt = 0;
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); if (v > peak) peak = v; sum += v * v; cnt++; }
  }
  const rms = Math.sqrt(sum / Math.max(1, cnt));
  const target = inp.theme === "raw-hem" ? -19 : -16; // Raw Hem sits a little lower
  const gain = Math.min(Math.pow(10, target / 20) / Math.max(rms, 1e-6), Math.pow(10, -1 / 20) / Math.max(peak, 1e-6));
  for (let ch = 0; ch < buf.numberOfChannels; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < d.length; i++) d[i] *= gain;
  }
  return buf;
}
