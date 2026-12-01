import { FORMATS, type Project } from "../model";
import { newProject } from "../project";
import { store } from "../store";
import { getConfig, setConfig, testConfig } from "../sync";
import { TEMPLATES } from "../templates";
import { chips, clear, h, overlay } from "./dom";

const PAPERS: [string, string][] = [
  ["Warm white", "#F2EEE6"],
  ["Bright white", "#FAFAF7"],
  ["Cream", "#E9DFC9"],
  ["Grey", "#C9C8C3"],
  ["Black", "#1A1A1A"],
];

export function openProjects(o: { current: Project; sync: () => Promise<string>; open: (p: Project) => Promise<void>; create: (p: Project) => Promise<void> }) {
  const body = h("div", { class: "body" });
  const { close } = overlay("Projects", body);

  // ---------------- new project form
  let format = "A1";
  let landscape = false;
  let paper = PAPERS[0][1];
  let template = "Flow field";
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
  const paperRow = h("div", { style: "display:flex;gap:10px;align-items:center" });
  const drawPapers = () => {
    paperRow.replaceChildren(
      ...PAPERS.map(([n, c]) => {
        const b = h("button", { "aria-label": n, title: n, style: `width:28px;height:28px;border-radius:50%;background:${c};border:${c === paper ? "2px solid #141414;outline:1px solid #ECE9E3;outline-offset:1px" : "1px solid #444"}` });
        b.onclick = () => { paper = c; drawPapers(); };
        return b;
      }),
      h("span", { class: "mono muted", style: "margin-left:auto" }, paper),
    );
  };
  drawPapers();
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
        h("span", { class: "muted" }, "Start from"), chips(Object.keys(TEMPLATES), template, (v) => (template = v), "Template"),
      ]),
      h("div", {}, [create]),
    ]),
  );

  // ---------------- list
  const list = h("div", { class: "plist" });
  body.append(h("section", { style: "display:flex;flex-direction:column;gap:12px" }, [h("span", { class: "label" }, "All projects"), list]));
  const drawList = async () => {
    const all = await store.list();
    clear(list).append(
      ...all.map((p) => {
        const img = p.thumb ? h("img", { src: p.thumb, alt: "" }) : h("div", { class: "ph" });
        const open = h("button", { class: "pcard" + (p.id === o.current.id ? " current" : "") }, [
          img,
          h("span", {}, p.name),
          h("span", { class: "mono muted" }, `${p.format ?? ""} · ${new Date(p.updated).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`),
        ]);
        open.onclick = async () => { close(); await o.open(p); };
        const dup = h("button", { class: "btn small" }, "Duplicate");
        dup.onclick = async () => {
          const c: Project = { ...structuredClone(p), id: crypto.randomUUID(), name: p.name + " copy", created: Date.now(), updated: Date.now() };
          await store.put(c);
          drawList();
        };
        const del = h("button", { class: "btn small" }, "Delete");
        del.onclick = async () => {
          if (p.id === o.current.id) return alert("This project is open. Open another one before deleting it.");
          if (!confirm(`Delete “${p.name}”? This cannot be undone.`)) return;
          await store.remove(p.id);
          drawList();
        };
        return h("div", { style: "display:flex;flex-direction:column;gap:6px" }, [open, h("div", { style: "display:flex;gap:6px" }, [dup, del])]);
      }),
    );
  };
  drawList();

  // ---------------- GitHub sync
  const cfg = getConfig();
  const token = h("input", { class: "field mono", type: "password", placeholder: "github_pat_…", value: cfg?.token ?? "", autocomplete: "off", style: "width:100%;font-size:12px" }) as HTMLInputElement;
  const repo = h("input", { class: "field mono", value: cfg?.repo ?? "wojtkiewicz-michal/appls-projects", style: "width:100%;font-size:12px" }) as HTMLInputElement;
  const msg = h("span", { class: "muted", style: "font-size:12px" }, cfg ? "Sync is on. Projects sync when saved and when the app opens." : "Off. Projects stay on this device only.");
  const saveCfg = h("button", { class: "btn small" }, "Save and test");
  saveCfg.onclick = async () => {
    if (!token.value.trim()) { setConfig(null); msg.textContent = "Sync turned off."; return; }
    const c = { token: token.value.trim(), repo: repo.value.trim(), branch: "main" };
    msg.textContent = "Testing…";
    try { await testConfig(c); setConfig(c); msg.textContent = "Connected. Sync is on."; }
    catch (e) { msg.textContent = `Could not connect: ${(e as Error).message}`; }
  };
  const now = h("button", { class: "btn small" }, "Sync now");
  now.onclick = async () => {
    msg.textContent = "Syncing…";
    try { msg.textContent = await o.sync(); drawList(); }
    catch (e) { msg.textContent = `Sync failed: ${(e as Error).message}`; }
  };
  body.append(
    h("section", { style: "display:flex;flex-direction:column;gap:10px" }, [
      h("span", { class: "label" }, "GitHub sync"),
      h("div", { class: "formgrid" }, [h("span", { class: "muted" }, "Repository"), repo, h("span", { class: "muted" }, "Access token"), token]),
      h("div", { style: "display:flex;gap:8px" }, [saveCfg, now]),
      msg,
      h("span", { class: "muted", style: "font-size:12px" }, "The token is stored on this device only. Each project is a folder with project.json, sketch.ts and thumb.jpg, so Claude can edit sketch.ts directly."),
    ]),
  );

  // install hint on iPad Safari when not installed
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone;
  if (!standalone && /iPad|Macintosh/.test(navigator.userAgent) && "ontouchend" in document) {
    body.append(h("p", { class: "muted", style: "font-size:12px;margin:0" }, "For offline use on iPad: tap Share › Add to Home Screen, then open APPLS from the Home Screen."));
  }
}
