// Animate-track inspector: drawing order, reveal, timing, sound.
import type { AnimSettings } from "../model";
import { ORDERS, REVEALS } from "../anim/timeline";
import { THEMES } from "../audio/score";
import { clear, h, slider, toggle } from "./dom";

export function renderAnimPanel(sec: HTMLElement, a: AnimSettings, onChange: (rebuild: boolean) => void, info: { usesTime?: boolean } = {}) {
  const set = (patch: Partial<AnimSettings>, rebuild = true) => {
    Object.assign(a, patch);
    onChange(rebuild);
    renderAnimPanel(sec, a, onChange, info);
  };
  const mode = h("div", { class: "chips", role: "group", "aria-label": "Animation" }, ([[false, "Reveal strokes"], [true, "Motion"]] as const).map(([m, name]) => {
    const b = h("button", { class: !!a.motion === m ? "on" : "" }, name);
    b.onclick = () => set({ motion: m });
    return b;
  }));
  const orderGrid = h("div", { class: "ogrid", role: "group", "aria-label": "Drawing order" }, ORDERS.map((o) => {
    const on = a.order === o.id || (o.id === "radial-out" && a.order === "radial-in");
    const b = h("button", { class: "ochip" + (on ? " on" : "") }, [h("span", {}, o.name), h("span", { class: "sub" }, o.sub)]);
    b.onclick = () => set({ order: o.id });
    return b;
  }));
  const extra: HTMLElement[] = [];
  if (a.order === "sweep") extra.push(slider("Angle", a.angle, 0, 360, 5, (v) => `${v}°`, (v) => { a.angle = v; onChange(true); }));
  if (a.order === "multiseed") extra.push(slider("Points", a.seedPoints, 1, 12, 1, (v) => String(v), (v) => { a.seedPoints = v; onChange(true); }));
  if (a.order === "multiseed" || a.order === "growth" || a.order === "shuffled") {
    const b = h("button", { class: "btn small" }, "New points");
    b.onclick = () => set({ orderSeed: Math.floor(Math.random() * 10000) });
    extra.push(h("div", { style: "display:flex;gap:10px;align-items:center" }, [h("span", { class: "mono muted" }, `seed ${a.orderSeed}`), b]));
  }
  extra.push(toggle(a.order === "radial-out" || a.order === "radial-in" ? "Inwards" : a.order === "length" ? "Long to short" : "Reverse order", a.reverse, (v) => set({ reverse: v, order: a.order === "radial-out" || a.order === "radial-in" ? (v ? "radial-in" : "radial-out") : a.order })));

  const reveal = h("div", { class: "chips", role: "group", "aria-label": "Each stroke" }, REVEALS.map((r) => {
    const b = h("button", { class: a.reveal === r.id ? "on" : "" }, r.name);
    b.onclick = () => set({ reveal: r.id });
    return b;
  }));
  if (a.reveal === "wipe" && a.order !== "sweep") extra.push(slider("Wipe angle", a.angle, 0, 360, 5, (v) => `${v}°`, (v) => { a.angle = v; onChange(true); }));

  const themes = h("div", { style: "display:flex;flex-direction:column;gap:2px" }, THEMES.map((t) => {
    const b = h("button", { class: "preset" + (a.theme === t.id ? " on" : ""), style: "flex-direction:column;align-items:flex-start" }, [h("span", {}, t.name), h("span", { class: "muted", style: "font-size:12px" }, t.sub)]);
    b.onclick = () => set({ theme: t.id }, false);
    return b;
  }));
  const reroll = h("button", { class: "btn small" }, "Re-roll music");
  reroll.onclick = () => set({ musicSeed: Math.floor(Math.random() * 10000) }, false);

  const framing = h("div", { class: "chips", role: "group", "aria-label": "Framing" }, (["fit", "fill"] as const).map((f) => {
    const b = h("button", { class: a.framing === f ? "on" : "" }, f === "fit" ? "Fit sheet" : "Fill frame");
    b.onclick = () => set({ framing: f });
    return b;
  }));
  const sound = [
    h("div", { class: "head", style: "margin-top:8px" }, [h("span", { class: "label" }, "Sound"), toggle("On", a.sound, (v) => set({ sound: v }, false))]),
    themes,
    slider("Pace", a.pace, 0, 1, 0.01, (v) => (v < 0.33 ? "slow" : v < 0.66 ? "medium" : "lively"), (v) => { a.pace = v; onChange(false); }),
  ];
  if (a.motion) {
    // Motion: the sketch runs again for every frame with s.time; nothing is revealed stroke by stroke
    const note = info.usesTime
      ? "The sketch runs again for every frame, with s.time counting the seconds. Everything it draws is shown at once."
      : "This sketch does not read s.time, so every frame is the same. Use s.time (seconds) in the code to make it move.";
    clear(sec).append(
      h("span", { class: "label" }, "Animation"),
      mode,
      h("span", { class: "muted", style: "font-size:12px" }, note),
      toggle("Render with print brushes", a.brushes, (v) => set({ brushes: v })),
      h("span", { class: "label", style: "margin-top:8px" }, "Timing"),
      slider("Length", a.length, 3, 120, 1, (v) => `${v} s`, (v) => { a.length = v; onChange(true); }),
      framing,
      ...sound,
      h("span", { class: "muted", style: "font-size:12px" }, "Music is ambient in Motion: it does not follow strokes."),
      h("div", { style: "display:flex;gap:10px;align-items:center" }, [h("span", { class: "muted" }, "Music seed"), h("span", { class: "mono" }, String(a.musicSeed)), h("span", { class: "spacer" }), reroll]),
    );
    return;
  }

  clear(sec).append(
    h("span", { class: "label" }, "Animation"),
    mode,
    h("span", { class: "label", style: "margin-top:8px" }, "Drawing order"),
    orderGrid,
    ...extra,
    h("span", { class: "label", style: "margin-top:8px" }, "Each stroke"),
    reveal,
    toggle("Render with print brushes", a.brushes, (v) => set({ brushes: v })),
    h("span", { class: "label", style: "margin-top:8px" }, "Timing"),
    slider("Drawing length", a.length, 3, 120, 1, (v) => `${v} s`, (v) => { a.length = v; onChange(true); }),
    slider("Overlap", a.overlap, 0, 0.95, 0.01, (v) => v.toFixed(2), (v) => { a.overlap = v; onChange(true); }),
    slider("Hold at end", a.hold, 0, 6, 0.5, (v) => `${v} s`, (v) => { a.hold = v; onChange(true); }),
    framing,
    ...sound,
    slider("Coupling to drawing", a.coupling, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`, (v) => { a.coupling = v; onChange(false); }),
    slider("Melody at convergence", a.legibility, 0, 1, 0.01, (v) => `${Math.round(v * 100)}%`, (v) => { a.legibility = v; onChange(false); }),
    h("div", { style: "display:flex;gap:10px;align-items:center" }, [h("span", { class: "muted" }, "Music seed"), h("span", { class: "mono" }, String(a.musicSeed)), h("span", { class: "spacer" }), reroll]),
  );
}
