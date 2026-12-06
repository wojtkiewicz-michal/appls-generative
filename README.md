# APPLS Generative

Personal creative-coding app for generative artworks: pen plots (iDraw H A1), giclée prints and portrait videos with generated sound. Runs in the browser on PC and as a Home Screen app on iPad, offline.

App: https://wojtkiewicz-michal.github.io/appls-generative/

## What it does

Tracks (switch at the top)
- **Plot**: exactly what the plotter draws. Brushes become real lines (hand-drawn wobble, dashes, contour-hatched width profiles, dry-brush bristles); every colour becomes its own pen layer. Plot time for what is on screen, per pen.
- **Print**: simulated media for giclée prints: 55 brushes (line weights, dashes, hand-drawn, modulated and one-sided, dry media and charcoal, sumi ink, watercolour with calm or lively blooms), brush gallery with live swatches and a parameter editor, colour per layer: single, palette (random per curve, by position, by length, seeded) or from code, palette generator (complementary, split, triadic, analogous).
- **Animate**: 9:16 preview with play, pause and scrub, with sound. 10 drawing orders (code, plot, sweep at any angle, radial out/in, growth, multi-seed, by length, by pen, shuffled, custom key from code), 6 reveals (appear, fade, draw on, from middle, wipe, ink build-up), length, overlap, hold, fit sheet or fill frame, optional print brushes.
  - **Motion** (Animate › Animation › Motion): instead of revealing strokes, the sketch runs again for every frame with `s.time` in seconds, and each frame shows everything it drew (wind in leaves, drifting fields). The preview drops frames on slow sketches; the video export renders every frame at 30 fps. Length, framing, brushes and sound (ambient in Motion) come from the Animate track. Template: "Komorebi (motion)".

Sound: eight themes. Phase Garden, Circuit Weather, Slow Bloom, Felt and Circuit, Late Room; and three technical ones made only of separate noises (no drones, beds or long scrapes), which build into a soundscape through pacing and intensity: each stretch between meeting points thickens towards the meeting point and drops after it, and the piece grows overall. From cold to warm: Glass Seam (short digital tones and clicks; a short line that keeps rewriting itself, legible only at meeting points), Inside Out (electric cracking and tapping: sparks, arcing, relays, hum bursts, raw data, tuned taps from which a three-note figure surfaces), Raw Hem (synthetic and rough, no melody: crunched noise, clipped thumps, buzz grains, snaps and jagged stutters with hard starts and abrupt stops; long strokes become an uneven grind; meeting points are a slam and a silence).

Export (only ticked files): plot SVG (all pens or one file per pen, optional optimisation: join, de-duplicate, sort); master raster JPEG/PNG at 150 to 400 dpi as one file with brushes or plain pens, sRGB profile; preview JPEG; video 1080 × 1920, 1080 × 1350 or 2160 × 3840 with sound; soundtrack WAV.

Projects and Studio (switch at the top left): **Projects** is a full-window gallery of all projects, newest first, with each project's variations; open a project or jump straight into one of its variations, rename, duplicate (assets included) or delete. **Studio** is the workspace; click the project name in the header to rename it.

Variations (inspector › Variations): saved states inside one project, so variants of a sketch don't become separate projects. Each keeps code, seed, parameters, pens, print and animation settings and a thumbnail. Click one to switch; `*` marks changes since it was saved (Update to overwrite, or Save as new variation). If a variation was saved with different code, the app asks whether to restore its code or keep the current code and apply only its settings. Exports from an unchanged variation carry its name in the file names. Old presets become variations automatically.

Storage: on the device, offline; optional GitHub sync to a private repo (Projects › GitHub sync, needs a fine-grained token with Contents read/write on that repo). Each project is a readable folder `projects/<yymmdd>_<name>/` with `project.json`, `sketch.ts`, `thumb.jpg`, `assets/` and `variations/<id>.json|.jpg`; edits to `sketch.ts` in the repo arrive in the app.

Sync runs only when you press **Sync** (header). The number on the button counts projects with changes not yet on GitHub. Each sync sends and receives in one go, then refreshes the gallery and the open project. Every file is compared three ways (this device, GitHub, the last sync), so changes from both devices are kept: variations merge one by one (added, renamed, edited or deleted on either device); if both devices changed the same variation, the other device's version is kept as "<name> (iPad)" / "(PC)"; if both changed a project's working state, the other one becomes a variation "From iPad · 6 Dec 14:05" (skipped when it is already one of the variations). A new device with sync set up downloads all projects on first launch. Deleting a synced project removes it from GitHub and your other devices at the next sync.

Names: every project starts with its creation date, `261206 Komorebi` (added automatically; renaming changes only the words). Folders use the same name, `projects/261206_komorebi/`, on GitHub, in exports and in backups.

Save all to disk (Projects view): writes every project into the exports folder as `projects/<yymmdd_name>/` with `sketch.ts`, `project.json`, `thumb.jpg`, `variations/<name>.ts|.json|.jpg` and `assets/` (exports stay in `exports/` next to them). On iPad it makes one ZIP for the share sheet.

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
  // s.time: seconds into a Motion animation (0 for plots, prints and stills); s.motion: true while rendering Motion
  // s.memo(key, () => heavySetUp()): computed once and reused between runs while code, seed, sheet and key match
})
```

- `geom`: circle, rect, length, mid, inCircle, inBounds, resample, simplify, hatch
- `list` (Grasshopper-style): range, divide, series, remap, longest, shortest, cross
- `field.angle(noise, { scale, curl, octaves })`, `trace.line(...)`, `trace.even(field, bounds, { separation, minSeparation, step })`. `separation` can be a number or a function `(x, y) => mm` for variable density.

## Artwork templates

New project: pick the template from the Start from dropdown (Blank is preselected). Starting points: Flow field, Grid and hatch, Rings, Image: flow lines, SVG, data and text. Artworks: Scribble pen (image) (add an image in Assets), Cracked strata, Murmuration, Komorebi (motion), Sunset, Sunset soft waves. Paper: five presets or your own colour (colour picker, which stays open while you refine the colour, or hex value).

## GitHub sync: one-time set-up

1. On GitHub create a private repository `appls-projects` (an empty one is fine; the app adds a README on first sync).
2. Settings › Developer settings › Personal access tokens › Fine-grained tokens › Generate: only `appls-projects`, Repository permissions › Contents: Read and write.
3. In the app: Projects › GitHub settings: repository `wojtkiewicz-michal/appls-projects`, paste the token, Save and test. Do this on each device (the token stays on the device).
4. Press Sync in the header: first on the device with most of the work, then on the other.

## Assets (images, SVG, data, fonts)

Each project has its own Assets (inspector › Assets › Add, or drag files onto the window). Supported: JPEG, PNG, WebP, HEIC (iPad), SVG, CSV/TSV, JSON, TXT. Assets are stored on the device and synced to GitHub in `projects/<name>/assets/`.

A `param('Image', '')` whose default is not a colour becomes an asset picker. An empty name means the first asset of that kind.

```ts
const img = s.image(name)  // whole image, centred in the working area (s.bounds); fit: contain (default) | cover | stretch | none
img.bounds                // where the image sits (mm): trace or fill within this
img.brightness(x, y)  // 0..1, also darkness, rgb, color, inside
img.edge(x, y)        // 0..1 edge strength;  img.angle(x, y) contour direction (radians)
const soft = img.blur(2)  // blurred copy, radius in mm
const d = s.svg(name)      // fitted whole and centred; fit 'none' keeps true mm size (centred). d.paths, d.colors, d.layers, d.bounds
const rows = s.data(name)                    // CSV → array of objects (numbers parsed), JSON → value, TXT → string
s.text('TITLE', x, y, { size: 5, font: 'hershey-sans', align: 'left', width })  // single-stroke text, size = cap height in mm
```

- Images are decoded at 4096 px on the long edge by default; change per project in Assets (1024, 2048, 4096). The originals are kept.
- Guide toggle in Assets shows the placed image under the drawing (preview only, never exported).
- Fonts (`fonts` export): hershey-sans, hershey-sans-med, hershey-serif, hershey-serif-italic, hershey-script, hershey-gothic, ems-readability, ems-tech. Hershey fonts are public domain; EMS fonts are SIL OFL (see `src/strokefonts/LICENSE.md`).
- Templates: "Image: flow lines" and "SVG, data and text".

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
