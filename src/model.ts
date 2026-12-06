// Shared data types between the sketch worker and the app.

export type Pt = [number, number];
export type Polyline = Pt[];

export interface LayerStyle {
  color: string; // pen / ink colour (hex)
  width: number; // nib width in mm
}

export interface LayerData extends LayerStyle {
  name: string;
  paths: Polyline[];
  keys?: (number | undefined)[]; // optional per-path animation keys from code
  colors?: (string | undefined)[]; // optional per-path colours from code
  brush?: string; // brush id set in code
}

export type ParamValue = number | boolean | string;

export interface ParamDef {
  name: string;
  kind: "number" | "boolean" | "color" | "asset";
  default: ParamValue;
  min?: number;
  max?: number;
  step?: number;
  unit?: string;
}

export interface SheetSpec {
  w: number; // mm
  h: number; // mm
  margin: number; // mm
  paper: string; // hex
}

export interface SketchResult {
  ok: boolean;
  error?: string;
  log: string[];
  params: ParamDef[];
  layers: LayerData[];
  sheet: SheetSpec;
  ms: number;
  guides?: Guide[]; // where images were placed, for the faint guide under the drawing
  usesTime?: boolean; // the sketch read s.time (it can move in Motion mode)
}

export interface Guide {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** A file added to a project: image, SVG drawing or data. */
export interface AssetRec {
  key: string; // projectId/name
  projectId: string;
  name: string;
  mime: string;
  blob: Blob;
  size: number;
  updated: number;
  sha?: string; // git blob sha when synced
  w?: number; // px for images
  h?: number;
}

export type AssetKind = "image" | "svg" | "data";

export interface Project {
  id: string;
  name: string; // without the date
  tag?: string; // yymmdd shown before the name, from the creation date
  created: number;
  updated: number;
  code: string;
  seed: number;
  params: Record<string, ParamValue>;
  sheet: SheetSpec;
  styles: Record<string, Partial<LayerStyle>>; // per-layer overrides set in the UI
  thumb?: string; // small data URL
  presets?: Preset[]; // legacy, migrated to variations on load
  activePreset?: string;
  variations?: Variation[];
  activeVariation?: string; // id
  exportVersion?: number;
  format?: string; // e.g. "A1"
  track?: Track;
  assetRes?: number; // long edge in px used for image sampling
  anim?: AnimSettings;
  print?: PrintSettings;
  sync?: SyncState;
}

export type Track = "plot" | "print" | "animate";

export type OrderKind = "code" | "plot" | "sweep" | "radial-out" | "radial-in" | "growth" | "multiseed" | "length" | "pen" | "shuffled" | "custom";
export type Reveal = "appear" | "fade" | "draw" | "middle" | "wipe" | "build";

export interface AnimSettings {
  order: OrderKind;
  angle: number; // degrees, for sweep and wipe
  seedPoints: number; // for multi-seed
  orderSeed: number;
  reverse: boolean; // e.g. long to short, radial in
  reveal: Reveal;
  length: number; // seconds of drawing
  overlap: number; // 0..0.95
  hold: number; // seconds on the finished piece
  framing: "fit" | "fill";
  theme: string;
  pace: number; // 0..1
  coupling: number; // 0..1
  legibility: number; // 0..1
  musicSeed: number;
  sound: boolean;
  brushes: boolean; // render with print-track brushes
  motion: boolean; // Motion mode: the sketch is re-run for every frame with s.time, instead of revealing strokes
}

export interface ColourMode {
  mode: "single" | "palette" | "code";
  palette?: string; // palette id
  dist?: "curve" | "position" | "length";
  seed?: number;
}

export interface PrintSettings {
  brush: Record<string, string>; // layer -> brush id
  colour: Record<string, ColourMode>; // layer -> colour mode
  custom: Record<string, Record<string, number>>; // brush id -> parameter overrides
}

export interface SyncState {
  repo?: string; // owner/name this project was synced with
  path?: string; // folder in the repo
  // what GitHub held after the last sync (git blob ids), used to tell which side changed what
  main?: string; // project.json
  code?: string; // sketch.ts
  vars?: Record<string, string>; // variation id -> variations/<id>.json
  assets?: Record<string, string>; // file name -> blob id
  lastSync?: number;
  // legacy (before 6 Dec 2026)
  codeSha?: string;
  jsonSha?: string;
  dirty?: boolean;
  renameFrom?: string;
}

/** A saved state of a project: code, seed, parameters, pens, print and animation settings. */
export interface Variation {
  id: string;
  name: string;
  created: number;
  updated: number;
  code: string;
  seed: number;
  params: Record<string, ParamValue>;
  styles: Record<string, Partial<LayerStyle>>;
  print?: PrintSettings;
  anim?: AnimSettings;
  thumb?: string; // small JPEG data URL (synced as variations/<id>.jpg)
}

export interface Preset {
  name: string;
  seed: number;
  params: Record<string, ParamValue>;
}

export const FORMATS: Record<string, [number, number]> = {
  A5: [148, 210],
  A4: [210, 297],
  A3: [297, 420],
  A2: [420, 594],
  A1: [594, 841],
  A0: [841, 1189],
  "9:16": [270, 480],
  "4:5": [320, 400],
  "1:1": [400, 400],
};

export const DEFAULT_ANIM: AnimSettings = {
  order: "multiseed", angle: 90, seedPoints: 5, orderSeed: 731, reverse: false, reveal: "draw",
  length: 28, overlap: 0.65, hold: 2, framing: "fit", theme: "slow-bloom", pace: 0.35, coupling: 0.35,
  legibility: 0.25, musicSeed: 5520, sound: true, brushes: false, motion: false,
};
