// Projects gallery: takes the main window. Pick a project (or one of its variations) to work on.
import type { Project } from "../model";
import { assetStore, store } from "../store";
import { renameProject } from "../variations";
import { clear, h } from "./dom";

export interface GalleryHooks {
  currentId: () => string;
  open: (p: Project, variationId?: string) => Promise<void>;
  /** Called after a project was renamed, duplicated or deleted. */
  changed: (p: Project | null) => void;
  /** Delete a project here and, when synced, from GitHub (all devices). */
  remove: (p: Project) => Promise<void>;
}

const fmtDate = (t: number) => new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

export async function renderGallery(root: HTMLElement, o: GalleryHooks): Promise<void> {
  const all = (await store.list()).sort((a, b) => b.updated - a.updated);
  const grid = h("div", { class: "ggrid" });
  clear(root).append(
    h("div", { class: "ghead" }, [h("span", { class: "label" }, "Projects"), h("span", { class: "mono muted" }, String(all.length))]),
    grid,
  );
  for (const p of all) grid.append(card(p));

  function card(p: Project): HTMLElement {
    const ratio = `${p.sheet.w} / ${p.sheet.h}`;
    const art = h("button", { class: "gart", "aria-label": `Open ${p.name}` }, [
      p.thumb ? h("img", { src: p.thumb, alt: "", style: `aspect-ratio:${ratio}` }) : h("div", { class: "ph", style: `aspect-ratio:${ratio}` }),
    ]);
    art.onclick = () => o.open(p);

    const nameEl = h("span", { class: "gname" }, p.name);
    const nv = p.variations?.length ?? 0;
    const meta = h("span", { class: "mono muted" }, [p.format && p.format !== "Custom" ? p.format : `${p.sheet.w} × ${p.sheet.h}`, nv ? ` · ${nv} variation${nv > 1 ? "s" : ""}` : "", ` · ${fmtDate(p.updated)}`].join(""));

    const strip = h("div", { class: "gvars" });
    for (const v of (p.variations ?? []).slice(0, 8)) {
      const b = h("button", { class: "gvar" + (v.id === p.activeVariation ? " on" : ""), title: v.name, "aria-label": `Open ${p.name}, ${v.name}` }, [
        v.thumb ? h("img", { src: v.thumb, alt: "" }) : h("span", { class: "mono" }, v.name.slice(0, 2)),
      ]);
      b.onclick = () => o.open(p, v.id);
      strip.append(b);
    }
    if (nv > 8) strip.append(h("span", { class: "mono muted" }, `+${nv - 8}`));

    const rename = h("button", { class: "link" }, "Rename");
    rename.onclick = () => {
      const input = h("input", { class: "field", value: p.name, "aria-label": "Project name" }) as HTMLInputElement;
      nameEl.replaceWith(input);
      input.focus();
      input.select();
      let done = false;
      const commit = async (save: boolean) => {
        if (done) return;
        done = true;
        if (save && input.value.trim() && input.value.trim() !== p.name) {
          renameProject(p, input.value);
          await store.put(p);
          o.changed(p);
        }
        nameEl.textContent = p.name;
        input.replaceWith(nameEl);
      };
      input.onkeydown = (e: KeyboardEvent) => { if (e.key === "Enter") commit(true); if (e.key === "Escape") commit(false); };
      input.onblur = () => commit(true);
    };
    const dup = h("button", { class: "link" }, "Duplicate");
    dup.onclick = async () => {
      const c: Project = { ...structuredClone(p), id: crypto.randomUUID(), name: p.name + " copy", created: Date.now(), updated: Date.now(), sync: undefined };
      await store.put(c);
      for (const a of await assetStore.list(p.id)) await assetStore.put({ ...a, key: `${c.id}/${a.name}`, projectId: c.id, sha: undefined });
      o.changed(c);
      renderGallery(root, o);
    };
    const del = h("button", { class: "link" }, "Delete");
    del.onclick = async () => {
      if (p.id === o.currentId()) return alert("This project is open. Open another one before deleting it.");
      const where = p.sync?.path ? "from this device, GitHub and your other devices" : "from this device";
      if (!confirm(`Delete “${p.name}” and its ${nv} variation${nv === 1 ? "" : "s"} ${where}? This cannot be undone.`)) return;
      await o.remove(p);
      o.changed(null);
      renderGallery(root, o);
    };

    return h("article", { class: "gcard" + (p.id === o.currentId() ? " current" : "") }, [
      art,
      h("div", { class: "ginfo" }, [nameEl, meta]),
      nv ? strip : null,
      h("div", { class: "gacts" }, [rename, dup, del]),
    ]);
  }
}
