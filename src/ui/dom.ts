type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | ((e: any) => void)>;

/** Tiny DOM helper: h('div', { class: 'x', onclick: fn }, [children]) */
export function h(tag: string, attrs: Attrs = {}, children: Child | Child[] = []): HTMLElement {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (typeof v === "function") (el as any)[k] = v;
    else el.setAttribute(k, v);
  }
  for (const c of Array.isArray(children) ? children : [children]) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return el;
}

export function clear<T extends HTMLElement>(el: T): T {
  el.replaceChildren();
  return el;
}

export function overlay(title: string, body: HTMLElement, foot?: HTMLElement): { close: () => void; root: HTMLElement } {
  const closeBtn = h("button", { class: "btn small" }, "Close");
  const sheet = h("div", { class: "sheet", role: "dialog", "aria-label": title }, [
    h("div", { class: "head" }, [h("h2", {}, title), closeBtn]),
    body,
    foot ?? null,
  ]);
  const root = h("div", { class: "overlay" }, [sheet]);
  const close = () => root.remove();
  closeBtn.onclick = close;
  root.onclick = (e: MouseEvent) => { if (e.target === root) close(); };
  document.body.append(root);
  return { close, root };
}

export function chips<T extends string>(items: T[], value: T, onChange: (v: T) => void, label = ""): HTMLElement {
  const wrap = h("div", { class: "chips", role: "group", "aria-label": label });
  const draw = (v: T) => {
    wrap.replaceChildren(
      ...items.map((it) => {
        const b = h("button", { class: it === v ? "on" : "", type: "button" }, it);
        b.onclick = () => { draw(it); onChange(it); };
        return b;
      }),
    );
  };
  draw(value);
  return wrap;
}

export function slider(label: string, value: number, min: number, max: number, step: number, fmt: (v: number) => string, onInput: (v: number) => void): HTMLElement {
  const val = h("span", { class: "val" }, fmt(value));
  const input = h("input", { type: "range", min: String(min), max: String(max), step: String(step) }) as HTMLInputElement;
  input.value = String(value);
  input.oninput = () => {
    const v = parseFloat(input.value);
    val.textContent = fmt(v);
    onInput(v);
  };
  return h("label", { class: "param" }, [h("span", { class: "row" }, [h("span", {}, label), val]), input]);
}

export function select(options: [string, string][], value: string, onChange: (v: string) => void, label = ""): HTMLSelectElement {
  const s = h("select", { class: "field", "aria-label": label }) as HTMLSelectElement;
  for (const [v, t] of options) {
    const o = h("option", { value: v }, t) as HTMLOptionElement;
    if (v === value) o.selected = true;
    s.append(o);
  }
  s.onchange = () => onChange(s.value);
  return s;
}

export function toggle(label: string, value: boolean, onChange: (v: boolean) => void): HTMLElement {
  const cb = h("input", { type: "checkbox" }) as HTMLInputElement;
  cb.checked = value;
  cb.onchange = () => onChange(cb.checked);
  return h("label", { class: "toggle" }, [cb, h("span", {}, label)]);
}
