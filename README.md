# APPLS Generative

Personal creative-coding app for generative artworks: pen plots (iDraw H A1), giclée prints and portrait videos with generated sound. Runs in the browser on PC and as a Home Screen app on iPad, offline.

App: https://wojtkiewicz-michal.github.io/appls-generative/

## Status: G1 feasibility build

Working now
- Projects stored on the device (IndexedDB), autosaved, with thumbnails, duplicate and delete
- New project: A5 to A0, 9:16, 4:5, 1:1 or custom mm, orientation, margin, paper colour, starter template
- Code editor (TypeScript), sketches run in a worker; endless loops are stopped after 8 s
- `param()` in code creates sliders, toggles and colour pickers; seed and presets
- Layers and pens: colour and nib width per pen
- Plot estimate for what is on screen (greedy path order), per pen, with editable plotter speeds
- Export only the files you tick:
  - Plot SVG in mm, one numbered Inkscape layer per pen (iDraw extension)
  - Master raster JPEG or PNG at 150/200/300 dpi as one file (A1 at 300 dpi = 7016 × 9933 px), sRGB profile embedded
  - Preview JPEG, 3000 or 2048 px long edge
  - Video 9:16, 1080 × 1920 or 2160 × 3840, 10/20/30 s, drawing order Multi-seed / Code / Sweep / By length, fit or fill, with the "Slow Bloom" soundtrack
- On PC (Chrome/Edge) you can choose an exports folder; files are written to `projects/<project>/exports/<plot|print|video>/`
- Works offline after the first visit

Later gates: GitHub sync of projects (G2), plot optimisation (G3), brushes and print track (G4), full animation and five sound themes (G5).

## Sketch API (module `appls`)

```ts
import { sketch, param, field, trace, geom, list, color } from 'appls'

export default sketch({ layers: { Ink: { color: '#1c1b19', width: 0.3 } } }, (s) => {
  const n = param('Lines', 40, { min: 1, max: 400, step: 1 })
  // s.w, s.h, s.margin, s.bounds (inside margin), s.sheet  — all in mm
  // s.random(a, b), s.randInt(a, b), s.pick(arr), s.gauss(), s.noise(x, y)
  // s.layer('Ink').add(polyline | polylines)   polyline = [[x, y], ...]
  // s.log(...)
})
```

- `geom`: circle, rect, length, mid, inCircle, inBounds, resample, simplify, hatch
- `list` (Grasshopper-style): range, divide, series, remap, longest, shortest, cross
- `field.angle(noise, { scale, curl, octaves })`, `trace.line(...)`, `trace.even(field, bounds, { separation, step })`

## G1 test checklist

iPad Pro (Safari)
1. Open the app URL, tap Share › Add to Home Screen, open APPLS from the Home Screen.
2. Turn on Aeroplane Mode, close and reopen the app: it should open and run the sketch.
3. Edit code and move sliders: the drawing updates.
4. Export: Plot SVG, Master JPEG at 300 dpi (A1), Preview JPEG, 10 s video. Tap Save on each and save to Files.
5. Check the JPEG opens at 7016 × 9933 px, and the video plays with sound.

PC (Chrome or Edge)
1. Open the URL; optionally install it (address bar install icon).
2. Export › Choose folder, then export all four files; they appear in the folder structure.
3. Open the SVG in Inkscape: layers named 1-Ink, 2-Indigo; size 594 × 841 mm.

## Development

```
npm install
npm run dev      # local server
npm run build    # production build in dist/
```

Fonts: Geist (SIL Open Font License), copied from the `geist` npm package at build time.
