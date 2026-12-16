import { textButton } from "../ui/icons";

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = "", text = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
}

export function button(label: string, run: () => void, title = label) {
  const b = textButton(label, "ghost", { title });
  b.onclick = run;
  return b;
}

export function input(type: string, label: string) {
  const node = el("input");
  node.type = type;
  node.setAttribute("aria-label", label);
  return node;
}

export function paintRange(range: HTMLInputElement) {
  const min = Number(range.min || 0),
    max = Number(range.max || 100);
  const percent = (100 * (range.valueAsNumber - min)) / (max - min);
  range.style.setProperty("--fill", Math.max(0, Math.min(100, percent)) + "%");
}

export function row(name: string, ...controls: HTMLElement[]) {
  const line = el("div", "sc-row");
  line.append(el("span", "", name), ...controls);
  return line;
}

export function layout(body: HTMLElement, bar: HTMLElement, model: HTMLElement, pane: HTMLElement, divider: HTMLElement) {
  const left = el("aside", "sc-left"),
    right = el("aside", "sc-right");
  const middle = el("div", "sc-middle");
  const key = "va.sculta.layout.v1";
  const prefs = { left: 240, right: 300, code: 30, tree: true, inspector: true };
  try {
    Object.assign(prefs, JSON.parse(localStorage.getItem(key) ?? "{}"));
  } catch {}
  const save = () => localStorage.setItem(key, JSON.stringify(prefs));
  const tree = button("Hierarchy", () => toggle("tree"));
  const inspect = button("Inspector", () => toggle("inspector"));
  const tools = el("div", "sc-panels");
  tools.append(tree, inspect);
  bar.prepend(tools);
  let narrowPanel: "tree" | "inspector" | null = "inspector";
  function toggle(which: "tree" | "inspector") {
    if (body.clientWidth <= 760) {
      narrowPanel = narrowPanel === which ? null : which;
      refresh();
      return;
    }
    prefs[which] = !prefs[which];
    save();
    refresh();
  }
  function splitter(side: "left" | "right") {
    const grip = el("div", "sc-grip");
    grip.tabIndex = 0;
    grip.setAttribute("role", "separator");
    grip.setAttribute("aria-orientation", "vertical");
    grip.setAttribute("aria-label", side === "left" ? "Hierarchy 너비" : "Inspector 너비");
    const resize = (width: number) => {
      prefs[side] = Math.max(side === "left" ? 160 : 246, Math.min(560, width));
      refresh();
      save();
    };
    grip.onpointerdown = (e) => grip.setPointerCapture(e.pointerId);
    grip.onpointermove = (e) => {
      if (!grip.hasPointerCapture(e.pointerId)) return;
      const r = body.getBoundingClientRect();
      resize(side === "left" ? e.clientX - r.left : r.right - e.clientX);
    };
    grip.onkeydown = (e) => {
      if (e.key === "ArrowLeft" || e.key === "ArrowRight")
        resize(prefs[side] + (e.key === "ArrowLeft" ? -10 : 10) * (side === "left" ? 1 : -1));
    };
    return grip;
  }
  const a = splitter("left"),
    b = splitter("right");
  middle.append(model, divider, pane);
  body.append(left, a, middle, b, right);
  function refresh() {
    const tiny = body.clientWidth <= 760;
    left.hidden = a.hidden = tiny ? narrowPanel !== "tree" : !prefs.tree;
    right.hidden = b.hidden = tiny ? narrowPanel !== "inspector" : !prefs.inspector;
    tree.setAttribute("aria-pressed", String(!left.hidden));
    inspect.setAttribute("aria-pressed", String(!right.hidden));
    left.style.width = prefs.left + "px";
    right.style.width = prefs.right + "px";
    pane.style.height = prefs.code + "%";
    divider.setAttribute("aria-valuenow", String(prefs.code));
    body.classList.toggle(
      "sc-small",
      tiny || body.clientWidth < 380 + (prefs.tree ? prefs.left : 0) + (prefs.inspector ? prefs.right : 0),
    );
  }
  divider.setAttribute("aria-orientation", "horizontal");
  divider.setAttribute("aria-label", "코드 영역 높이");
  const height = (v: number) => {
    prefs.code = Math.round(Math.max(12, Math.min(70, v)));
    refresh();
    save();
  };
  divider.onpointerdown = (e) => divider.setPointerCapture(e.pointerId);
  divider.onpointermove = (e) => {
    if (divider.hasPointerCapture(e.pointerId))
      height((100 * (middle.getBoundingClientRect().bottom - e.clientY)) / middle.clientHeight);
  };
  divider.onkeydown = (e) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") height(prefs.code + (e.key === "ArrowUp" ? 5 : -5));
  };
  new ResizeObserver(refresh).observe(body);
  refresh();
  return {
    left,
    right,
    shown: () => !left.hidden,
    show: (v: boolean) => {
      if (v === left.hidden) toggle("tree");
    },
  };
}
