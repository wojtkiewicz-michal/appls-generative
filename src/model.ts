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
}

export type ParamValue = number | boolean | string;

export interface ParamDef {
  name: string;
  kind: "number" | "boolean" | "color";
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
}

export interface Project {
  id: string;
  name: string;
  created: number;
  updated: number;
  code: string;
  seed: number;
  params: Record<string, ParamValue>;
  sheet: SheetSpec;
  styles: Record<string, Partial<LayerStyle>>; // per-layer overrides set in the UI
  thumb?: string; // small data URL
  presets?: Preset[];
  activePreset?: string;
  exportVersion?: number;
  format?: string; // e.g. "A1"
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
