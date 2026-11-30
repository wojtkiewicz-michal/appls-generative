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
