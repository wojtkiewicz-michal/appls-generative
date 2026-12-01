// Print-track inspector: brush and colour per layer, palettes.
import type { ColourMode, LayerData, PrintSettings } from "../model";
import { BRUSHES, BRUSH_GROUPS, PALETTES, getBrush, harmony } from "../brushes/library";
import { paletteById } from "../brushes/render";
import { chips, clear, h, select } from "./dom";
import { openGallery } from "./gallery";

export function renderPrintPanel(sec: HTMLElement, o: { layers: LayerData[]; print: PrintSettings; paper: string; onChange: () => void; setColor: (layer: string, color: string) => void }) {
  clear(sec).append(h("div", { class: "head" }, [h("span", { class: "label" }, "Layers · brush and colour"), h("button", { class: "btn small", onclick: () => openGallery({ ...o, onChange: () => { o.onChange(); renderPrintPanel(sec, o); } }) }, "Brush gallery")]));
  for (const l of o.layers) {
    const brushId = o.print.brush[l.name] ?? l.brush ?? "";
    const groups = BRUSH_GROUPS.map((g) => {
      const og = h("optgroup", { label: g }) as HTMLOptGroupElement;
      for (const b of BRUSHES.filter((x) => x.group === g)) {
        const opt = h("option", { value: b.id }, b.name) as HTMLOptionElement;
        if (b.id === brushId) opt.selected = true;
        og.append(opt);
      }
      return og;
    });
    const sel = h("select", { class: "field", "aria-label": `${l.name} brush`, style: "width:100%" }, [h("option", { value: "" }, "Pen as plotted"), ...groups]) as HTMLSelectElement;
    if (!brushId) (sel.firstElementChild as HTMLOptionElement).selected = true;
    sel.onchange = () => {
      if (sel.value) o.print.brush[l.name] = sel.value;
      else delete o.print.brush[l.name];
      o.onChange();
    };
    const mode: ColourMode = o.print.colour[l.name] ?? { mode: "single" };
    const setMode = (m: Partial<ColourMode>) => {
      o.print.colour[l.name] = { ...mode, ...m };
      o.onChange();
      renderPrintPanel(sec, o);
    };
    const c = h("input", { type: "color", value: l.color, "aria-label": `${l.name} colour` }) as HTMLInputElement;
    c.onchange = () => {
      o.setColor(l.name, c.value);
    };
    const block = h("div", { class: "player", style: "display:flex;flex-direction:column;gap:8px;padding:10px 0;border-top:1px solid #222" }, [
      h("div", { style: "display:flex;gap:8px;align-items:center" }, [c, h("span", { style: "flex:1" }, l.name), h("span", { class: "muted", style: "font-size:11px" }, getBrush(brushId || undefined).plot === "none" && brushId ? "print only" : "")]),
      sel,
      chips(["Single", "Palette", "From code"], mode.mode === "palette" ? "Palette" : mode.mode === "code" ? "From code" : "Single", (v) => setMode({ mode: v === "Palette" ? "palette" : v === "From code" ? "code" : "single", palette: mode.palette ?? PALETTES[0].id, dist: mode.dist ?? "curve", seed: mode.seed ?? 412 }), "Colour mode"),
    ]);
    if (mode.mode === "palette") {
      const cols = paletteById(mode.palette);
      const strip = h("div", { style: "display:flex;height:18px;border-radius:2px;overflow:hidden" }, cols.map((col) => h("span", { style: `flex:1;background:${col}` })));
      const palOpts: [string, string][] = PALETTES.map((p) => [p.id, `${p.name} · ${p.harmony}`]);
      if (mode.palette?.startsWith("custom:")) palOpts.unshift([mode.palette, "Generated"]);
      const base = h("input", { type: "color", value: cols[0], "aria-label": "Base colour" }) as HTMLInputElement;
      let rule: "complementary" | "split" | "triadic" | "analogous" = "complementary";
      const gen = h("button", { class: "btn small" }, "Generate");
      gen.onclick = () => setMode({ palette: "custom:" + harmony(base.value, rule).colors.join(",") });
      const shuffle = h("button", { class: "btn small" }, "Shuffle");
      shuffle.onclick = () => setMode({ seed: Math.floor(Math.random() * 10000) });
      block.append(
        strip,
        select(palOpts, mode.palette ?? PALETTES[0].id, (v) => setMode({ palette: v }), "Palette"),
        h("div", { style: "display:flex;gap:8px;align-items:center;flex-wrap:wrap" }, [
          select([["curve", "Random per curve"], ["position", "By position"], ["length", "By length"]], mode.dist ?? "curve", (v) => setMode({ dist: v as ColourMode["dist"] }), "Distribution"),
          h("span", { class: "mono muted" }, `seed ${mode.seed ?? 412}`),
          shuffle,
        ]),
        h("div", { style: "display:flex;gap:8px;align-items:center;flex-wrap:wrap" }, [
          base,
          select([["complementary", "Complementary"], ["split", "Split"], ["triadic", "Triadic"], ["analogous", "Analogous"]], rule, (v) => (rule = v as typeof rule), "Harmony"),
          gen,
        ]),
      );
    }
    sec.append(block);
  }
  sec.append(h("span", { class: "muted", style: "font-size:12px" }, "On the plot track every colour becomes its own pen layer."));
}
