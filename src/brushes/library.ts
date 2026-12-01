// Brush presets and colour palettes. All sizes in millimetres.

export type BrushKind = "line" | "ribbon" | "nib" | "dry" | "charcoal" | "sumi" | "wash";
export type PlotMode = "native" | "fill" | "bristles" | "none";
export type BrushGroup = "Line weight" | "Dash and dot" | "Hand-drawn" | "Technical" | "Modulated and one-sided" | "Dry media" | "Watercolour and ink";

export interface BrushDef {
  id: string;
  name: string;
  group: BrushGroup;
  kind: BrushKind;
  plot: PlotMode;
  p: Record<string, number>;
  dash?: number[]; // mm, on/off pairs; tiny "on" values make dots
  custom?: boolean;
}

/** Parameters every brush understands, with editor ranges. */
export const PARAMS: Record<string, { label: string; min: number; max: number; step: number; unit?: string }> = {
  width: { label: "Width", min: 0.05, max: 30, step: 0.05, unit: "mm" },
  opacity: { label: "Opacity", min: 0.05, max: 1, step: 0.01 },
  wobble: { label: "Wobble", min: 0, max: 4, step: 0.05, unit: "mm" },
  wobbleLen: { label: "Wobble length", min: 2, max: 120, step: 1, unit: "mm" },
  tremor: { label: "Tremor", min: 0, max: 1, step: 0.01, unit: "mm" },
  passes: { label: "Passes", min: 1, max: 5, step: 1 },
  overshoot: { label: "Overshoot at ends", min: 0, max: 15, step: 0.5, unit: "mm" },
  skips: { label: "Pen skips per metre", min: 0, max: 40, step: 0.5 },
  profile: { label: "Profile (0 even · 1 taper · 2 swell · 3 wave · 4 complex · 5 tail · 6 brush)", min: 0, max: 6, step: 1 },
  waves: { label: "Waves", min: 1, max: 12, step: 1 },
  side: { label: "Side (0 both · 1 left · −1 right)", min: -1, max: 1, step: 1 },
  minWidth: { label: "Minimum width", min: 0, max: 5, step: 0.05, unit: "mm" },
  nibAngle: { label: "Nib angle", min: -90, max: 90, step: 1, unit: "°" },
  bristles: { label: "Bristles", min: 4, max: 90, step: 1 },
  dryness: { label: "Dryness", min: 0, max: 1, step: 0.01 },
  fade: { label: "Ink runs out", min: 0, max: 1, step: 0.01 },
  split: { label: "Split bristles", min: 0, max: 1, step: 1 },
  scrub: { label: "Scrub", min: 0, max: 6, step: 0.1, unit: "mm" },
  grain: { label: "Grain", min: 0, max: 1, step: 0.01 },
  softness: { label: "Softness", min: 0, max: 1, step: 0.01 },
  bleed: { label: "Bleed", min: 0, max: 5, step: 0.1, unit: "mm" },
  layers: { label: "Glaze layers", min: 4, max: 40, step: 1 },
  variance: { label: "Edge variance", min: 0, max: 1.2, step: 0.01 },
  edge: { label: "Edge darkening", min: 0, max: 1, step: 0.01 },
  blooms: { label: "Blooms", min: 0, max: 6, step: 1 },
  bloomSize: { label: "Bloom size", min: 0.1, max: 1.5, step: 0.05 },
  granulation: { label: "Granulation", min: 0, max: 1, step: 0.01 },
  hatch: { label: "Plot hatch spacing", min: 0.15, max: 2, step: 0.05, unit: "mm" },
};

const B = (id: string, name: string, group: BrushGroup, kind: BrushKind, plot: PlotMode, p: Record<string, number>, dash?: number[]): BrushDef => ({ id, name, group, kind, plot, p: { opacity: 1, ...p }, dash });

const WEIGHTS = [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.7, 0.8, 1, 1.2, 1.5, 2, 3, 5];

export const BRUSHES: BrushDef[] = [
  ...WEIGHTS.map((w) => B(`w-${w}`, `${w} mm`, "Line weight", "line", "native", { width: w })),

  B("dash-2-1", "Dashed 2 : 1", "Dash and dot", "line", "native", { width: 0.3 }, [2.4, 1.2]),
  B("dash-long", "Long dash", "Dash and dot", "line", "native", { width: 0.3 }, [4.8, 1.6]),
  B("dash-short", "Short dash", "Dash and dot", "line", "native", { width: 0.3 }, [1, 1]),
  B("dotted", "Dotted", "Dash and dot", "line", "native", { width: 0.4 }, [0.01, 1.4]),
  B("dash-dot", "Dash dot", "Dash and dot", "line", "native", { width: 0.3 }, [3.2, 1.2, 0.01, 1.2]),
  B("dash-dot-dot", "Dash dot dot", "Dash and dot", "line", "native", { width: 0.3 }, [3.2, 1.2, 0.01, 1.2, 0.01, 1.2]),
  B("dots-sparse", "Sparse dots", "Dash and dot", "line", "native", { width: 0.5 }, [0.01, 3]),
  B("dash-irregular", "Irregular · seeded", "Dash and dot", "line", "native", { width: 0.3 }, [2.8, 0.8, 1.2, 1.4, 4.4, 1, 0.6, 1.2, 2, 0.8]),
  B("stitch", "Stitch", "Dash and dot", "line", "native", { width: 0.2 }, [0.6, 0.6]),

  B("hand-steady", "Steady hand", "Hand-drawn", "line", "native", { width: 0.35, wobble: 0.5, wobbleLen: 60 }),
  B("hand-tremor", "Tremor", "Hand-drawn", "line", "native", { width: 0.4, wobble: 0.6, wobbleLen: 25, tremor: 0.1 }),
  B("hand-sketchy", "Sketchy, 3 passes", "Hand-drawn", "line", "native", { width: 0.25, wobble: 0.9, wobbleLen: 30, passes: 3 }),
  B("hand-overshoot", "Overshoot", "Hand-drawn", "line", "native", { width: 0.35, wobble: 0.5, wobbleLen: 40, overshoot: 4 }),
  B("hand-skips", "Pen skips", "Hand-drawn", "line", "native", { width: 0.45, wobble: 0.4, wobbleLen: 60, skips: 6 }),
  B("hand-pencil", "Pencil", "Hand-drawn", "line", "native", { width: 0.5, wobble: 0.5, wobbleLen: 35, tremor: 0.05, opacity: 0.7 }),
  B("hand-ballpoint", "Ballpoint, blotted", "Hand-drawn", "line", "native", { width: 0.35, wobble: 0.4, wobbleLen: 50, opacity: 0.92 }),

  B("fineliner", "Fineliner", "Technical", "line", "native", { width: 0.3 }),
  B("triple", "Triple line", "Technical", "line", "native", { width: 0.2, passes: 3, passGap: 1.2 }),

  B("taper", "Taper", "Modulated and one-sided", "ribbon", "fill", { width: 3, profile: 1, hatch: 0.3 }),
  B("pressure-swell", "Pressure, single swell", "Modulated and one-sided", "ribbon", "fill", { width: 3.2, profile: 2, hatch: 0.3 }),
  B("pressure-wave", "Pressure wave", "Modulated and one-sided", "ribbon", "fill", { width: 2.6, profile: 3, waves: 5, hatch: 0.3 }),
  B("pressure-complex", "Pressure, complex", "Modulated and one-sided", "ribbon", "fill", { width: 2.6, profile: 4, hatch: 0.3 }),
  B("one-arc", "One-sided arc", "Modulated and one-sided", "ribbon", "fill", { width: 4.4, profile: 2, side: 1, hatch: 0.3 }),
  B("one-waves", "One-sided waves", "Modulated and one-sided", "ribbon", "fill", { width: 2.6, profile: 3, waves: 4, side: 1, hatch: 0.3 }),
  B("one-tail", "One-sided tail swell", "Modulated and one-sided", "ribbon", "fill", { width: 5, profile: 5, side: -1, hatch: 0.3 }),
  B("nib-40", "Broad nib 40°", "Modulated and one-sided", "nib", "fill", { width: 3.4, nibAngle: -40, minWidth: 0.25, hatch: 0.3 }),

  B("dry", "Dry brush", "Dry media", "dry", "bristles", { width: 4.4, bristles: 46, dryness: 0.35, fade: 0.6 }),
  B("dry-sparse", "Very dry, sparse", "Dry media", "dry", "bristles", { width: 5.4, bristles: 34, dryness: 0.6, fade: 0.7 }),
  B("scumble", "Scumble, scrubbed", "Dry media", "dry", "bristles", { width: 1.2, bristles: 7, dryness: 0.25, fade: 0.1, scrub: 2.4, opacity: 0.75 }),
  B("dry-split", "Split bristles", "Dry media", "dry", "bristles", { width: 6, bristles: 40, dryness: 0.15, fade: 0.55, split: 1 }),
  B("flying-white", "Flying white", "Dry media", "dry", "bristles", { width: 7, bristles: 70, dryness: 0.1, fade: 0.9 }),
  B("charcoal", "Charcoal", "Dry media", "charcoal", "none", { width: 3, grain: 0.55, softness: 0.15, opacity: 0.85 }),
  B("charcoal-soft", "Charcoal, soft smudge", "Dry media", "charcoal", "none", { width: 4.8, grain: 0.35, softness: 0.8, opacity: 0.7 }),
  B("charcoal-hard", "Compressed charcoal", "Dry media", "charcoal", "none", { width: 2.2, grain: 0.8, softness: 0, opacity: 0.97 }),

  B("sumi", "Sumi, wet", "Watercolour and ink", "sumi", "none", { width: 6, profile: 6, bleed: 1.2, opacity: 0.95 }),
  B("wc-flat", "Watercolour, flat", "Watercolour and ink", "wash", "none", { width: 9, layers: 16, variance: 0.22, edge: 0.25, opacity: 0.7 }),
  B("wc-wash", "Watercolour wash", "Watercolour and ink", "wash", "none", { width: 9, layers: 18, variance: 0.55, edge: 0.55, opacity: 0.7, granulation: 0.2 }),
  B("wc-variegated", "Variegated", "Watercolour and ink", "wash", "none", { width: 10, layers: 20, variance: 0.8, edge: 0.7, opacity: 0.72, granulation: 0.6 }),
  B("wc-glaze", "Glaze, layered", "Watercolour and ink", "wash", "none", { width: 10, layers: 12, variance: 0.38, edge: 0.95, opacity: 0.55 }),
  B("wc-bloom-calm", "Calm bloom", "Watercolour and ink", "wash", "none", { width: 11, layers: 18, variance: 0.35, edge: 0.5, opacity: 0.7, blooms: 1, bloomSize: 0.9 }),
  B("wc-bloom", "Watercolour bloom", "Watercolour and ink", "wash", "none", { width: 9, layers: 18, variance: 0.6, edge: 0.7, opacity: 0.72, blooms: 2, bloomSize: 0.7 }),
];

export const BRUSH_GROUPS: BrushGroup[] = ["Line weight", "Dash and dot", "Hand-drawn", "Technical", "Modulated and one-sided", "Dry media", "Watercolour and ink"];

export function getBrush(id: string | undefined, custom: Record<string, Record<string, number>> = {}): BrushDef {
  const base = BRUSHES.find((b) => b.id === id) ?? BRUSHES.find((b) => b.id === "fineliner")!;
  const o = custom[base.id];
  return o ? { ...base, p: { ...base.p, ...o } } : base;
}

// ------------------------------------------------------------------ palettes

export interface Palette {
  id: string;
  name: string;
  harmony: string;
  colors: string[];
  weights: number[];
}

export const PALETTES: Palette[] = [
  { id: "indigo-ochre", name: "Indigo and Ochre", harmony: "complementary", colors: ["#2b3f73", "#4d6aa8", "#b88a3e", "#d7b26b", "#1c1b19"], weights: [28, 18, 20, 12, 22] },
  { id: "oxide-teal", name: "Oxide and Teal", harmony: "split complementary", colors: ["#9a4a3a", "#c97b5e", "#2f6f6a", "#6fa39b", "#1c1b19"], weights: [24, 16, 24, 14, 22] },
  { id: "three-earths", name: "Three Earths", harmony: "triadic, muted", colors: ["#8c3b3b", "#3b6e8c", "#a38f3b", "#5a2e22", "#1c1b19"], weights: [20, 20, 20, 20, 20] },
  { id: "slate-blues", name: "Slate Blues", harmony: "analogous", colors: ["#1f2f4a", "#2b4a7d", "#5a7fb0", "#8fa9cf", "#1c1b19"], weights: [22, 26, 22, 12, 18] },
  { id: "studio-earth", name: "Studio Earth", harmony: "curated", colors: ["#1c1b19", "#5a2e22", "#9a4a3a", "#b88a3e", "#2b3f73"], weights: [30, 18, 18, 16, 18] },
];

function hexToHsl(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const l = (mx + mn) / 2;
  if (mx === mn) return [0, 0, l];
  const d = mx - mn;
  const s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
  const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}
function hslToHex(h: number, s: number, l: number): string {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  const to = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

/** Generate a 5-colour palette that stays readable on light paper. */
export function harmony(base: string, rule: "complementary" | "split" | "triadic" | "analogous"): Palette {
  const [h, s0, l0] = hexToHsl(base);
  const s = Math.min(0.55, Math.max(0.25, s0));
  const l = Math.min(0.42, Math.max(0.22, l0));
  const hues = rule === "complementary" ? [h, h, h + 180, h + 180] : rule === "split" ? [h, h + 150, h + 210, h] : rule === "triadic" ? [h, h + 120, h + 240, h] : [h - 30, h, h + 30, h + 15];
  const colors = hues.map((hh, i) => hslToHex(hh, s * (i % 2 ? 0.85 : 1), Math.min(0.55, l + (i % 2 ? 0.14 : 0))));
  colors.push(hslToHex(h, 0.08, 0.11));
  return { id: `gen-${rule}-${base.slice(1)}`, name: `Generated · ${rule}`, harmony: rule, colors, weights: [24, 16, 24, 14, 22] };
}
