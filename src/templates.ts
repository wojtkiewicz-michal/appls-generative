// Starter sketches offered when creating a project.
import komorebi from "./templates/komorebi.txt?raw";
import scribblePen from "./templates/scribble-pen.txt?raw";
import crackedStrata from "./templates/cracked-strata.txt?raw";
import murmuration from "./templates/murmuration.txt?raw";
import sunset from "./templates/sunset.txt?raw";
import sunsetWaves from "./templates/sunset-waves.txt?raw";

export const TEMPLATES: Record<string, string> = {
  "Flow field": `// Flow field · evenly spaced streamlines, two pens
import { sketch, param, field, trace, geom } from 'appls'

export default sketch({
  layers: {
    Ink: { color: '#1c1b19', width: 0.3 },
    Indigo: { color: '#2b3f73', width: 0.5 },
  },
}, (s) => {
  const spacing = param('Spacing', 3.4, { min: 1, max: 10, unit: 'mm' })
  const step = param('Step', 1.1, { min: 0.3, max: 4, unit: 'mm' })
  const scale = param('Scale', 0.004, { min: 0.001, max: 0.02, step: 0.0005 })
  const curl = param('Curl', 0.35, { min: 0, max: 1 })
  const accent = param('Accent radius', 150, { min: 0, max: 400, unit: 'mm' })

  const f = field.angle(s.noise, { scale, curl })
  const lines = trace.even(f, s.bounds, { separation: spacing, step, random: () => s.random() })

  const cx = s.w * 0.64, cy = s.h * 0.66
  for (const l of lines) {
    const pen = geom.inCircle(geom.mid(l), cx, cy, accent) ? 'Indigo' : 'Ink'
    s.layer(pen).add(l)
  }
  s.log(lines.length + ' lines')
})
`,
  "Grid and hatch": `// Grid of hatched cells, angle driven by noise
import { sketch, param, geom, list } from 'appls'

export default sketch((s) => {
  const cols = param('Columns', 12, { min: 2, max: 40, step: 1 })
  const gap = param('Gap', 3, { min: 0, max: 20, unit: 'mm' })
  const spacing = param('Hatch spacing', 1.6, { min: 0.4, max: 6, unit: 'mm' })
  const turbulence = param('Turbulence', 0.08, { min: 0, max: 0.4 })

  const b = s.bounds
  const cell = (b.w - gap * (cols - 1)) / cols
  const rows = Math.floor((b.h + gap) / (cell + gap))
  for (const [i, j] of list.cross(list.range(cols), list.range(rows))) {
    const x = b.x + i * (cell + gap), y = b.y + j * (cell + gap)
    const a = s.noise(i * turbulence * 4, j * turbulence * 4) * Math.PI
    s.layer('Ink').add(geom.hatch({ x, y, w: cell, h: cell }, a, spacing))
  }
})
`,
  "Rings": `// Concentric distorted rings
import { sketch, param } from 'appls'

export default sketch((s) => {
  const count = param('Rings', 60, { min: 5, max: 200, step: 1 })
  const wobble = param('Wobble', 6, { min: 0, max: 30, unit: 'mm' })
  const freq = param('Frequency', 3, { min: 1, max: 12, step: 1 })
  const cx = s.w / 2, cy = s.h / 2
  const rMax = Math.min(s.bounds.w, s.bounds.h) / 2
  for (let k = 1; k <= count; k++) {
    const r = (k / count) * rMax
    const pts: [number, number][] = []
    for (let i = 0; i <= 360; i++) {
      const t = (i / 360) * Math.PI * 2
      const rr = r + wobble * (k / count) * s.noise(Math.cos(t) * freq * 0.3 + k * 0.05, Math.sin(t) * freq * 0.3)
      pts.push([cx + rr * Math.cos(t), cy + rr * Math.sin(t)])
    }
    s.layer('Ink').add(pts)
  }
})
`,
  "Image: flow lines": `// Flow lines that follow a photograph: dense where it is dark, open where it is light.
// Add an image in Assets (inspector), then pick it below.
import { sketch, param, field, trace } from 'appls'

export default sketch({ layers: { Ink: { color: '#1c1b19', width: 0.3 } } }, (s) => {
  const name = param('Image', '')                      // empty = first image in Assets
  const dark = param('Spacing in darks', 1.2, { min: 0.4, max: 5, unit: 'mm' })
  const light = param('Spacing in lights', 9, { min: 2, max: 25, unit: 'mm' })
  const contrast = param('Contrast', 1.6, { min: 0.4, max: 4 })
  const follow = param('Follow edges', 0.7, { min: 0, max: 1 })
  const softness = param('Softness', 2, { min: 0, max: 10, unit: 'mm' })

  const img = s.image(name)                           // whole image, centred in the working area
  const soft = img.blur(softness)
  const wander = field.angle(s.noise, { scale: 0.005, curl: 0.25 })

  // blend the image's contour direction with a gentle noise field
  const f = (x: number, y: number) => {
    const a = soft.angle(x, y), b = wander(x, y)
    const w = Math.min(1, soft.edge(x, y) * 3) * follow
    return Math.atan2(w * Math.sin(2 * a) + (1 - w) * Math.sin(2 * b), w * Math.cos(2 * a) + (1 - w) * Math.cos(2 * b)) / 2
  }
  const lines = trace.even(f, img.bounds, {             // fill exactly the area the image covers
    separation: (x, y) => dark + (light - dark) * Math.pow(soft.brightness(x, y), contrast),
    minSeparation: dark,
    step: 0.7,
    random: () => s.random(),
  })
  s.layer('Ink').add(lines)
  s.log(lines.length + ' lines')
})
`,
  "SVG, data and text": `// Your own linework (SVG from Rhino or Illustrator), values from a CSV, and single-stroke text.
// Add an .svg (and optionally a .csv with a numeric column 'value') in Assets.
import { sketch, param, geom, fonts } from 'appls'

export default sketch((s) => {
  const drawing = param('Drawing', '')                // empty = first SVG in Assets
  const copies = param('Echoes', 6, { min: 1, max: 30, step: 1 })
  const spread = param('Spread', 2.5, { min: 0, max: 15, unit: 'mm' })
  const title = param('Title size', 6, { min: 2, max: 30, unit: 'mm' })

  const d = s.svg(drawing)                           // whole drawing, centred
  for (let k = 0; k < copies; k++) {
    const o = k * spread
    s.layer('Ink').add(d.paths.map((p) => p.map(([x, y]) => [x + o, y - o] as [number, number])))
  }

  // optional data: one tick per row, length from the 'value' column
  try {
    const rows = s.data<{ value: number }[]>('')
    const max = Math.max(...rows.map((r) => r.value))
    rows.forEach((r, i) => {
      const x = s.bounds.x + (i / Math.max(1, rows.length - 1)) * s.bounds.w
      s.layer('Data').add([[x, s.h - s.margin], [x, s.h - s.margin - (r.value / max) * 20]])
    })
  } catch { /* no data file: skip */ }

  s.layer('Text').add(s.text('UNTITLED STUDY', s.bounds.x, s.margin * 0.7, { size: title, font: fonts[0] }))
  s.layer('Text').add(s.text('pen plotted · 2026', s.w - s.margin, s.h - s.margin * 0.4, { size: title * 0.45, font: 'hershey-script', align: 'right' }))
})
`,
  Blank: `import { sketch, param } from 'appls'

export default sketch((s) => {
  const n = param('Lines', 40, { min: 1, max: 400, step: 1 })
  for (let i = 0; i < n; i++) {
    const y = s.bounds.y + (i / (n - 1)) * s.bounds.h
    s.layer('Ink').add([[s.bounds.x, y], [s.bounds.x + s.bounds.w, y]])
  }
})
`,
  "Scribble pen (image)": scribblePen,
  "Cracked strata": crackedStrata,
  "Murmuration": murmuration,
  "Komorebi (motion)": komorebi,
  "Sunset": sunset,
  "Sunset soft waves": sunsetWaves,
};

/** Finished artworks (the rest are starting points). */
export const ARTWORKS = ["Scribble pen (image)", "Cracked strata", "Murmuration", "Komorebi (motion)", "Sunset", "Sunset soft waves"];

/** First comment line of a template, as a one-line description. */
export function templateNote(name: string): string {
  const first = (TEMPLATES[name] ?? "").split("\n").find((l) => l.startsWith("//"));
  return first ? first.replace(/^\/\/\s*/, "").replace(/^[^·]*·\s*/, "") : "";
}
