# APPLS Generative

Personal creative-coding app for generative artworks: pen plots (iDraw H A1), giclée prints and portrait videos with generated sound. Runs in the browser on PC and as a Home Screen app on iPad, offline.

App: https://wojtkiewicz-michal.github.io/appls-generative/

## What it does

Tracks (switch at the top)
- **Plot**: exactly what the plotter draws. Brushes become real lines (hand-drawn wobble, dashes, contour-hatched width profiles, dry-brush bristles); every colour becomes its own pen layer. Plot time for what is on screen, per pen.
- **Print**: simulated media for giclée prints: 55 brushes (line weights, dashes, hand-drawn, modulated and one-sided, dry media and charcoal, sumi ink, watercolour with calm or lively blooms), brush gallery with live swatches and a parameter editor, colour per layer: single, palette (random per curve, by position, by length, seeded) or from code, palette generator (complementary, split, triadic, analogous).
- **Animate**: 9:16 preview with play, pause and scrub, with sound. 10 drawing orders (code, plot, sweep at any angle, radial out/in, growth, multi-seed, by length, by pen, shuffled, custom key from code), 6 reveals (appear, fade, draw on, from middle, wipe, ink build-up), length, overlap, hold, fit sheet or fill frame, optional print brushes.

Sound: five themes (Phase Garden, Circuit Weather, Slow Bloom, Felt and Circuit, Late Room). Minimal and abstract; fragments shaped by the drawing, legible phrases only at convergence moments; it begins with the first mark, resolves on the last strokes, then the hold lets it decay. Pace, coupling, melody at convergence, music seed.

Export (only ticked files): plot SVG (all pens or one file per pen, optional optimisation: join, de-duplicate, sort); master raster JPEG/PNG at 150 to 400 dpi as one file with brushes or plain pens, sRGB profile; preview JPEG; video 1080 × 1920, 1080 × 1350 or 2160 × 3840 with sound; soundtrack WAV.

Projects: stored on the device, offline; optional GitHub sync to a private repo (Projects › GitHub sync, needs a fine-grained token with Contents read/write on that repo). Each project is a readable folder `projects/<yyyy-mm>_<name>/` with `project.json`, `sketch.ts`, `thumb.jpg`; edits to `sketch.ts` in the repo arrive in the app.

In code: `s.layer('Ink', { brush: 'wc-wash' })` sets a brush; `layer.add(path, { key, color })` sets a per-path animation key and colour.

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

## Test checklist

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
