// Plotter SVG: millimetre units, one Inkscape layer per pen, named with a leading number
// so the iDraw Inkscape extension can plot layer by layer.
import type { LayerData, SheetSpec } from "../model";

const f = (n: number) => (Math.round(n * 1000) / 1000).toString();

function esc(s: string) {
  return s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
}

export function layerSvg(sheet: SheetSpec, layers: LayerData[], title: string): string {
  const out: string[] = [];
  out.push('<?xml version="1.0" encoding="UTF-8"?>');
  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" ` +
      `width="${f(sheet.w)}mm" height="${f(sheet.h)}mm" viewBox="0 0 ${f(sheet.w)} ${f(sheet.h)}">`,
  );
  out.push(`<title>${esc(title)}</title>`);
  layers.forEach((l, i) => {
    out.push(
      `<g inkscape:groupmode="layer" inkscape:label="${i + 1}-${esc(l.name)}" id="layer${i + 1}" ` +
        `fill="none" stroke="${l.color}" stroke-width="${f(l.width)}" stroke-linecap="round" stroke-linejoin="round">`,
    );
    for (const p of l.paths) {
      let d = `M${f(p[0][0])} ${f(p[0][1])}`;
      for (let k = 1; k < p.length; k++) d += `L${f(p[k][0])} ${f(p[k][1])}`;
      out.push(`<path d="${d}"/>`);
    }
    out.push("</g>");
  });
  out.push("</svg>");
  return out.join("\n");
}
