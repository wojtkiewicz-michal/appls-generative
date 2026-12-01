// Brush gallery with live swatches and a parameter editor.
import type { LayerData, PrintSettings } from "../model";
import { BRUSHES, BRUSH_GROUPS, PARAMS, getBrush, type BrushDef } from "../brushes/library";
import { drawBrushStroke } from "../brushes/render";
import { chips, clear, h, overlay, slider } from "./dom";

const SW = 300, SH = 100; // css px
const MM_W = 80, MM_H = 26;

function swatch(b: BrushDef, color: string, paper: string): HTMLCanvasElement {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const c = document.createElement("canvas");
  c.width = SW * dpr;
  c.height = SH * dpr;
  c.style.width = "100%";
  c.style.aspectRatio = `${SW} / ${SH}`;
  c.style.display = "block";
  const x = c.getContext("2d")!;
  x.fillStyle = paper;
  x.fillRect(0, 0, c.width, c.height);
  const k = c.width / MM_W;
  const path: [number, number][] = [];
  for (let i = 0; i <= 120; i++) {
    const t = i / 120;
    path.push([5 + t * (MM_W - 10), MM_H / 2 + 5 * Math.sin(2 * Math.PI * t * 0.9 + 0.4)]);
  }
  drawBrushStroke(x, path, b, color, { scale: k, ox: 0, oy: 0 }, [0, 0], { paper, minPx: 0.6 });
  return c;
}

export function openGallery(o: { layers: LayerData[]; print: PrintSettings; paper: string; layer?: string; onChange: () => void }) {
  const body = h("div", { class: "body gallery" });
  const { root } = overlay("Brushes", body);
  (root.firstElementChild as HTMLElement).style.width = "min(1180px, 100%)";
  let layerName = o.layer ?? o.layers[0]?.name ?? "";
  const layer = () => o.layers.find((l) => l.name === layerName) ?? o.layers[0];
  const current = () => o.print.brush[layerName] ?? layer()?.brush ?? "fineliner";

  const editor = h("div", { class: "brush-editor" });
  const grid = h("div", { class: "brush-groups" });
  const top = h("div", { style: "display:flex;gap:12px;align-items:center;flex-wrap:wrap" });
  body.append(top, h("div", { class: "gallery-split" }, [grid, editor]));

  const drawTop = () => {
    clear(top).append(
      h("span", { class: "muted" }, "Layer"),
      chips(o.layers.map((l) => l.name), layerName, (v) => { layerName = v; drawGrid(); drawEditor(); }, "Layer"),
      h("span", { class: "muted", style: "font-size:12px;margin-left:auto" }, "Swatches use the layer colour. Tap to apply."),
    );
  };
  const drawGrid = () => {
    clear(grid);
    const col = layer()?.color ?? "#1c1b19";
    for (const g of BRUSH_GROUPS) {
      const items = BRUSHES.filter((b) => b.group === g);
      const cards = items.map((b0) => {
        const b = getBrush(b0.id, o.print.custom);
        const on = b.id === current();
        const tag = b.plot === "native" ? "Plot · Print" : b.plot === "fill" ? "Print · plot as fill" : b.plot === "bristles" ? "Print · plot as bristles" : "Print only";
        const card = h("button", { class: "bcard" + (on ? " on" : ""), title: b.name }, [
          swatch(b, col, o.paper),
          h("span", { class: "row" }, [h("span", {}, b.name), h("span", { class: "muted", style: "font-size:11px" }, tag)]),
        ]);
        card.onclick = () => {
          o.print.brush[layerName] = b.id;
          o.onChange();
          drawGrid();
          drawEditor();
        };
        return card;
      });
      grid.append(h("section", { class: "bgroup" }, [h("span", { class: "label" }, `${g} · ${items.length}`), h("div", { class: "bgrid" }, cards)]));
    }
  };
  let previewHost: HTMLElement;
  const refreshPreview = () => {
    const b = getBrush(current(), o.print.custom);
    clear(previewHost).append(swatch(b, layer()?.color ?? "#1c1b19", o.paper));
  };
  const drawEditor = () => {
    const b = getBrush(current(), o.print.custom);
    previewHost = h("div");
    clear(editor).append(
      h("div", { class: "head" }, [h("h3", { style: "margin:0;font-size:15px;font-weight:500" }, b.name), h("span", { class: "muted", style: "font-size:12px" }, b.group)]),
      previewHost,
    );
    refreshPreview();
    const keys = Object.keys(b.p).filter((k) => PARAMS[k]);
    for (const key of keys) {
      const d = PARAMS[key];
      editor.append(
        slider(d.label, b.p[key], d.min, d.max, d.step, (v) => `${+v.toFixed(3)}${d.unit ? " " + d.unit : ""}`, (v) => {
          o.print.custom[b.id] = { ...(o.print.custom[b.id] ?? {}), [key]: v };
          refreshPreview();
          clearTimeout(t);
          t = window.setTimeout(() => { o.onChange(); drawGrid(); }, 350);
        }),
      );
    }
    const reset = h("button", { class: "btn small" }, "Reset to preset");
    reset.onclick = () => { delete o.print.custom[b.id]; o.onChange(); drawGrid(); drawEditor(); };
    editor.append(
      h("span", { class: "muted", style: "font-size:12px" }, b.plot === "none" ? "Print only: the plotter draws the centreline." : "Plot track draws this brush as real lines."),
      reset,
    );
  };
  let t = 0;
  drawTop();
  drawGrid();
  drawEditor();
}
