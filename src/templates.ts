// Starter sketches offered when creating a project.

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
  Blank: `import { sketch, param } from 'appls'

export default sketch((s) => {
  const n = param('Lines', 40, { min: 1, max: 400, step: 1 })
  for (let i = 0; i < n; i++) {
    const y = s.bounds.y + (i / (n - 1)) * s.bounds.h
    s.layer('Ink').add([[s.bounds.x, y], [s.bounds.x + s.bounds.w, y]])
  }
})
`,
};
