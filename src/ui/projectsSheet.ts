import { FORMATS, type Project } from "../model";
import { newProject } from "../project";
import { getConfig, setConfig, testConfig } from "../sync";
import { ARTWORKS, TEMPLATES, templateNote } from "../templates";
import { chips, h, overlay } from "./dom";

const PAPERS: [string, string][] = [
  ["Warm white", "#F2EEE6"],
  ["Bright white", "#FAFAF7"],
  ["Cream", "#E9DFC9"],
  ["Grey", "#C9C8C3"],
  ["Black", "#1A1A1A"],
];

/** New project form. */
export function openNewProject(o: { create: (p: Project) => Promise<void> }) {
  const body = h("div", { class: "body" });
  const { close } = overlay("New project", body);

  // ---------------- new project form
  let format = "A1";
  let landscape = false;
  let paper = PAPERS[0][1];
  let template = "Blank";
  const name = h("input", { class: "field", value: "Untitled", style: "width:100%" }) as HTMLInputElement;
  const wIn = h("input", { class: "field mono", inputmode: "decimal", style: "width:80px;font-size:12px" }) as HTMLInputElement;
  const hIn = h("input", { class: "field mono", inputmode: "decimal", style: "width:80px;font-size:12px" }) as HTMLInputElement;
  const mIn = h("input", { class: "field mono", inputmode: "decimal", value: "40", style: "width:64px;font-size:12px" }) as HTMLInputElement;
  const setSize = () => {
    if (format === "Custom") return;
    let [w, hh] = FORMATS[format];
    if (landscape) [w, hh] = [hh, w];
    wIn.value = String(w);
    hIn.value = String(hh);
  };
  setSize();
  wIn.oninput = hIn.oninput = () => (format = "Custom");
  const paperRow = h("div", { style: "display:flex;gap:10px;align-items:center;flex-wrap:wrap" });
  const ring = (el: HTMLElement, on: boolean) => {
    el.style.border = on ? "2px solid #141414" : "1px solid #444";
    el.style.outline = on ? "1px solid #ECE9E3" : "none";
    el.style.outlineOffset = "1px";
  };
  // your own colour: a picker (system colour wheel on iPad and PC) and an editable hex value
  const picker = h("input", { type: "color", "aria-label": "Choose your own paper colour", class: "swatchpick" }) as HTMLInputElement;
  const hex = h("input", { class: "field mono", "aria-label": "Paper colour (hex)", spellcheck: "false", style: "width:92px;font-size:12px;margin-left:auto" }) as HTMLInputElement;
  // live while you drag in the colour window; it closes only when you click away or press Done
  picker.oninput = () => { paper = picker.value.toUpperCase(); drawPapers(true); };
  picker.onchange = () => { paper = picker.value.toUpperCase(); drawPapers(true); };
  hex.onchange = () => {
    let v = hex.value.trim();
    if (!v.startsWith("#")) v = "#" + v;
    if (/^#[0-9a-f]{3}$/i.test(v)) v = "#" + [...v.slice(1)].map((c) => c + c).join("");
    if (/^#[0-9a-f]{6}$/i.test(v)) paper = v.toUpperCase();
    drawPapers();
    hex.value = paper;
  };
  // swatches are built once and only restyled: re-creating the picker would close its colour window mid-drag
  const swatches = PAPERS.map(([n, c]) => {
    const btn = h("button", { "aria-label": n, title: n, style: `width:28px;height:28px;border-radius:50%;background:${c}` });
    btn.onclick = () => { paper = c; drawPapers(); };
    return { c, btn };
  });
  paperRow.append(...swatches.map((x) => x.btn), picker, hex);
  const drawPapers = (fromPicker = false) => {
    const preset = PAPERS.some(([, c]) => c.toUpperCase() === paper.toUpperCase());
    for (const { c, btn } of swatches) ring(btn, c.toUpperCase() === paper.toUpperCase());
    if (!fromPicker) picker.value = /^#[0-9a-f]{6}$/i.test(paper) ? paper.toLowerCase() : "#f2eee6";
    ring(picker, !preset);
    picker.classList.toggle("empty", preset); // shows the neutral wheel until you pick your own
    picker.title = preset ? "Your own colour" : `Your own colour: ${paper}`;
    if (document.activeElement !== hex) hex.value = paper;
  };
  drawPapers();
  // starting template: a dropdown, Blank preselected; starters and finished artworks in their own groups
  const tplSel = h("select", { class: "field", "aria-label": "Start from template", style: "width:100%" }) as HTMLSelectElement;
  const opt = (k: string) => h("option", { value: k }, k);
  const starters = Object.keys(TEMPLATES).filter((k) => k !== "Blank" && !ARTWORKS.includes(k));
  tplSel.append(
    opt("Blank"),
    h("optgroup", { label: "Starting points" }, starters.map(opt)),
    h("optgroup", { label: "Artworks" }, ARTWORKS.filter((k) => k in TEMPLATES).map(opt)),
  );
  tplSel.value = template;
  const tplNote = h("span", { class: "muted", style: "font-size:12px" }, "An empty sketch: write your own, or ask Claude for one.");
  tplSel.onchange = () => {
    template = tplSel.value;
    tplNote.textContent = templateNote(template) || "An empty sketch: write your own, or ask Claude for one.";
    // Komorebi draws only light: start it on black paper
    if (template.startsWith("Komorebi")) { paper = "#1A1A1A"; drawPapers(); }
  };
  const create = h("button", { class: "btn primary" }, "Create project");
  create.onclick = async () => {
    const w = parseFloat(wIn.value);
    const hh = parseFloat(hIn.value);
    const m = parseFloat(mIn.value) || 0;
    if (!(w > 0 && hh > 0)) return alert("Please enter the sheet size in mm.");
    const p = newProject(name.value.trim() || "Untitled", { w, h: hh, margin: m, paper }, format, template);
    close();
    await o.create(p);
  };
  body.append(
    h("section", { style: "display:flex;flex-direction:column;gap:12px" }, [
      h("span", { class: "label" }, "New project"),
      h("div", { class: "formgrid" }, [
        h("span", { class: "muted" }, "Name"), name,
        h("span", { class: "muted" }, "Format"), chips([...Object.keys(FORMATS), "Custom"], format, (v) => { format = v; setSize(); }, "Format"),
        h("span", { class: "muted" }, "Orientation"), chips(["Portrait", "Landscape"], "Portrait", (v) => { landscape = v === "Landscape"; setSize(); }, "Orientation"),
        h("span", { class: "muted" }, "Size"), h("div", { style: "display:flex;gap:8px;align-items:center" }, [wIn, h("span", { class: "muted" }, "×"), hIn, h("span", { class: "muted" }, "mm")]),
        h("span", { class: "muted" }, "Margin"), h("div", { style: "display:flex;gap:8px;align-items:center" }, [mIn, h("span", { class: "muted" }, "mm")]),
        h("span", { class: "muted" }, "Paper"), paperRow,
        h("span", { class: "muted" }, "Start from"), h("div", { style: "display:flex;flex-direction:column;gap:6px;min-width:0" }, [tplSel, tplNote]),
      ]),
      h("div", {}, [create]),
    ]),
  );

}

/** GitHub sync settings. */
export function openSync(o: { sync: () => Promise<string>; done: () => void }) {
  const body = h("div", { class: "body" });
  overlay("GitHub sync", body);
  const cfg = getConfig();
  const token = h("input", { class: "field mono", type: "password", placeholder: "github_pat_…", value: cfg?.token ?? "", autocomplete: "off", style: "width:100%;font-size:12px" }) as HTMLInputElement;
  const repo = h("input", { class: "field mono", value: cfg?.repo ?? "wojtkiewicz-michal/appls-projects", style: "width:100%;font-size:12px" }) as HTMLInputElement;
  const msg = h("span", { class: "muted", style: "font-size:12px" }, cfg ? "Sync is on. Press Sync in the header to send and receive." : "Off. Projects stay on this device only.");
  const saveCfg = h("button", { class: "btn small" }, "Save and test");
  saveCfg.onclick = async () => {
    if (!token.value.trim()) { setConfig(null); msg.textContent = "Sync turned off."; return; }
    const c = { token: token.value.trim(), repo: repo.value.trim(), branch: "main" };
    msg.textContent = "Testing…";
    try { await testConfig(c); setConfig(c); msg.textContent = "Connected. Sync is on: press Sync in the header to send and receive."; o.done(); }
    catch (e) { msg.textContent = `Could not connect: ${(e as Error).message}`; }
  };
  const now = h("button", { class: "btn small" }, "Sync now");
  now.onclick = async () => {
    msg.textContent = "Syncing…";
    try { msg.textContent = await o.sync(); o.done(); }
    catch (e) { msg.textContent = `Sync failed: ${(e as Error).message}`; }
  };
  body.append(
    h("section", { style: "display:flex;flex-direction:column;gap:10px" }, [
      h("span", { class: "label" }, "GitHub sync"),
      h("div", { class: "formgrid" }, [h("span", { class: "muted" }, "Repository"), repo, h("span", { class: "muted" }, "Access token"), token]),
      h("div", { style: "display:flex;gap:8px" }, [saveCfg, now]),
      msg,
      h("span", { class: "muted", style: "font-size:12px" }, "The token is stored on this device only. Each project is a folder with project.json, sketch.ts, thumb.jpg, assets and variation thumbnails, so Claude can edit sketch.ts directly."),
    ]),
  );

  // install hint on iPad Safari when not installed
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone;
  if (!standalone && /iPad|Macintosh/.test(navigator.userAgent) && "ontouchend" in document) {
    body.append(h("p", { class: "muted", style: "font-size:12px;margin:0" }, "For offline use on iPad: tap Share › Add to Home Screen, then open APPLS from the Home Screen."));
  }
}
