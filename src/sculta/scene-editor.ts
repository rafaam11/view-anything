import { type Mesh, Sphere, Vector3, type Object3D } from "three";
import { Gizmo } from "./gizmo";
import type { Snapshot } from "./persistence";
import { declarations } from "./parameters";
import { transformPanel } from "./transform";
import { UNITS, UNIT_MM, type Unit } from "../three/core/frames";
import { iconButton } from "../ui/icons";
import { SelectionOutline } from "../three/core/selection-outline";
import { fitDistance } from "../three/core/views";
import type { ThreeViewer } from "../three/viewer";
import {
  ancestors,
  appearance,
  applyMaterial,
  bounds,
  type Changes,
  type Entry,
  indexScene,
  leaves,
  place,
  restoreOriginals,
  retain,
  type Values,
} from "./scene-state";
import { button, el, input, row, paintRange } from "./ui";
import { sceneNavigation } from "./scene-navigation";

export type Statistics = Record<
  string,
  { volume: number | null; surface_area: number | null; watertight: boolean | null; verts: number; tris: number }
>;
type HistoryItem = { values: Values; isolated?: Set<string> };
export class SceneEditor {
  private gizmo: Gizmo;
  private stats: Statistics = {};
  private isolated?: Set<string>;
  showCode?: (start: number, length: number) => void;
  snapshot(): Snapshot {
    const { camera, controls, viewCamera } = this.viewer.stage;
    return {
      version: 1,
      values: retain(this.entries, this.values),
      selected: this.selected.filter((e) => e.stable).map((e) => e.key),
      expanded: [...this.expanded],
      scroll: this.tree.scrollTop,
      position: camera.position.toArray(),
      target: controls.target.toArray(),
      quaternion: camera.quaternion.toArray(),
      parallel: viewCamera !== camera,
    };
  }
  entries: Entry[] = [];
  selected: Entry[] = [];
  values: Values = {};
  private byObject = new Map<Object3D, Entry>();
  private expanded = new Set<string>();
  private tree = el("div", "sc-tree");
  private search = input("search", "오브젝트 검색");
  private count = el("div", "sc-count");
  private details = el("div", "sc-details");
  private outline: SelectionOutline;
  private previous: HistoryItem[] = [];
  private next: HistoryItem[] = [];
  private last?: { x: number; y: number; index: number; hits: Entry[] };
  world = false;
  unit: Unit = "mm";
  private lastTreeClick?: { key: string; time: number };
  private menu?: HTMLElement;

  constructor(
    readonly viewer: ThreeViewer,
    left: HTMLElement,
    right: HTMLElement,
    model: HTMLElement,
    readonly editor: HTMLTextAreaElement,
  ) {
    const { stage, tools } = viewer;
    this.outline = new SelectionOutline(tools.clipper.planes);
    const nav = sceneNavigation(stage, model, tools);
    this.gizmo = new Gizmo(this, model);
    stage.afterRender = () => {
      this.gizmo.camera();
      this.outline.draw(stage);
      nav.paint();
    };
    stage.onCameraChange(() => {
      this.last = undefined;
    });
    window.addEventListener("pagehide", () => this.outline.dispose(), { once: true });
    viewer.beforeReplace = () => {
      this.gizmo.finish(true);
      this.outline.select([]);
      restoreOriginals(this.entries);
    };
    tools.scenePick = {
      accept: (o) => {
        const e = this.byObject.get(o);
        return !!e && !this.locked(e) && (this.values[e.key]?.opacity ?? appearance(e.original[0]).opacity) > 0;
      },
      choose: (objects, event) => {
        const hits = objects.map((o) => this.byObject.get(o)!);
        const { clientX: x, clientY: y } = event;
        const last = this.last;
        const repeat =
          last && Math.hypot(last.x - x, last.y - y) < 4 && hits.length && hits.every((h, i) => last.hits[i] === h);
        const index = repeat && last && !event.ctrlKey ? (last.index + 1) % hits.length : 0;
        this.last = { x, y, index, hits };
        this.select(hits[index], event.ctrlKey);
      },
    };
    stage.canvas.addEventListener("dblclick", (e) => {
      if (!e.altKey && e.button === 0) {
        this.select(this.last?.hits[0]);
        if (this.selected.length) this.focus();
      }
    });
    this.search.placeholder = "이름 또는 그룹 검색";
    this.search.oninput = () => {
      this.tree.scrollTop = 0;
      this.renderTree();
    };
    left.append(el("div", "sc-head", "Hierarchy"), this.search, this.tree, this.count);
    const tabs = el("div", "sc-tabs");
    tabs.append(
      button("Inspector", () => this.inspect()),
      button("전체 초기화", () => this.reset()),
    );
    right.append(tabs, this.details);
    window.addEventListener(
      "pointerdown",
      (e) => {
        if (!this.menu?.contains(e.target as Node)) this.menu?.remove();
      },
      true,
    );
    window.addEventListener(
      "keydown",
      (e) => {
        if (
          e.defaultPrevented ||
          e.isComposing ||
          e.altKey ||
          document.querySelector("dialog[open]") ||
          (e.target as Element)?.closest?.("input,textarea,select,[contenteditable=true]")
        )
          return;
        if (e.target instanceof HTMLElement && e.target.closest(".sc-param")) return;
        if (e.ctrlKey && (e.code === "KeyZ" || e.code === "KeyY")) this.undo(e.code === "KeyY");
        else if (e.ctrlKey || e.metaKey) return;
        else if (this.gizmo.handle(e.code.replace(/^Key/, ""))) {
          e.preventDefault();
          return;
        } else if (e.code === "KeyF") this.focus();
        else if (e.code === "KeyH") e.shiftKey ? this.showAll() : this.patch(this.selected, { hidden: true });
        else if (e.key === "Escape") {
          if (this.menu?.isConnected) this.menu.remove();
          else if (!viewer.menubar.close()) this.select();
        } else return;
        e.preventDefault();
      },
      true,
    );
    this.inspect();
  }

  adopt(stats: Statistics = {}, saved?: Snapshot) {
    this.stats = stats;
    const file = this.viewer.model.files[0];
    const source = this.viewer.objects.get(file.id)!.group.userData.scultaUnit;
    this.unit = UNITS.includes(source) ? source : "mm";
    const first = !this.entries.length;
    const selected = new Set(this.selected.map((e) => e.key));
    const scroll = this.tree.scrollTop;
    this.lastTreeClick = undefined;
    this.entries = indexScene(file.root, this.viewer.objects.get(file.id)!);
    this.byObject = new Map(this.entries.map((e) => [e.object, e]));
    this.values = retain(this.entries, this.values);
    this.previous = this.previous.map((item) => ({ ...item, values: retain(this.entries, item.values) }));
    this.next = this.next.map((item) => ({ ...item, values: retain(this.entries, item.values) }));
    this.selected = this.entries.filter((e) => selected.has(e.key));
    this.expanded = new Set(this.entries.filter((e) => (first ? !e.parent : this.expanded.has(e.key))).map((e) => e.key));
    if (first && saved) {
      this.values = retain(this.entries, saved.values);
      this.selected = this.entries.filter((e) => e.stable && saved.selected.includes(e.key));
      this.expanded = new Set(saved.expanded);
      const { stage } = this.viewer;
      stage.camera.position.fromArray(saved.position);
      stage.camera.quaternion.fromArray(saved.quaternion);
      stage.controls.target.fromArray(saved.target);
      stage.controls.update();
      stage.setParallel(saved.parallel);
    }
    this.last = undefined;
    this.menu?.remove();
    this.menu = undefined;
    this.refresh();
    this.tree.scrollTop = saved?.scroll ?? scroll;
  }

  private locked(e: Entry) {
    return [e, ...ancestors(e)].some((p) => this.values[p.key]?.locked);
  }
  private visible(e: Entry) {
    return [e, ...ancestors(e)].every((p) => !this.values[p.key]?.hidden);
  }
  private highlight() {
    this.gizmo.sync();
    this.outline.select(
      leaves(this.selected)
        .filter((e) => this.visible(e))
        .map((e) => e.object as Mesh),
    );
    this.viewer.stage.requestRender();
  }
  applyDrag(values: Values) {
    this.values = values;
    for (const e of this.selected) place(e, values[e.key] ?? {});
    this.viewer.stage.requestRender();
    this.inspect();
  }
  refresh() {
    for (const entry of this.entries) {
      const v = this.values[entry.key] ?? {};
      entry.object.visible = entry.node.visible = !v.hidden;
      place(entry, v);
      applyMaterial(entry, v, this.viewer.tools.displayMode);
    }
    this.last = undefined;
    this.viewer.stage.updateBounds();
    this.highlight();
    this.renderTree();
    this.inspect();
  }

  select(entry?: Entry, multi = false) {
    this.selected = !entry
      ? []
      : !multi
        ? [entry]
        : this.selected.includes(entry)
          ? this.selected.filter((e) => e !== entry)
          : [...this.selected, entry];
    if (entry) {
      for (const p of ancestors(entry)) this.expanded.add(p.key);
      if (!this.matches(entry)) this.search.value = "";
    }
    this.highlight();
    this.renderTree(entry);
    this.inspect();
  }

  focus() {
    const { camera, controls } = this.viewer.stage;
    if (!this.selected.length) return this.viewer.stage.fitAll();
    const { center, radius } = bounds(this.selected).getBoundingSphere(new Sphere());
    const dir = camera.getWorldDirection(new Vector3());
    controls.target.copy(center);
    camera.position
      .copy(center)
      .addScaledVector(dir, -fitDistance(Math.max(radius, 0.001), camera.fov, camera.aspect) * 1.1);
    controls.update();
    this.viewer.stage.cameraMoved();
  }

  record(before = this.values) {
    this.previous.push({ values: before, isolated: this.isolated });
    if (this.previous.length > 100) this.previous.shift();
    this.next = [];
  }
  undo(redo: boolean) {
    const v = (redo ? this.next : this.previous).pop();
    if (!v) return;
    (redo ? this.previous : this.next).push({ values: this.values, isolated: this.isolated });
    this.isolated = v.isolated;
    this.values = v.values;
    this.refresh();
  }
  patch(entries: Entry[], patch: Changes, live = false) {
    if (!entries.length) return;
    if (!live) this.record();
    this.values = { ...this.values };
    for (const entry of entries) {
      const v = (this.values[entry.key] = { ...this.values[entry.key], ...patch });
      if (live) applyMaterial(entry, v, this.viewer.tools.displayMode);
    }
    if (live) this.viewer.stage.requestRender();
    else this.refresh();
  }
  private reset() {
    this.record();
    this.isolated = undefined;
    this.values = {};
    this.refresh();
  }
  private isolate() {
    if (this.isolated) {
      const hidden = this.isolated;
      this.record();
      this.isolated = undefined;
      this.values = { ...this.values };
      for (const e of this.entries) this.values[e.key] = { ...this.values[e.key], hidden: hidden.has(e.key) };
      this.refresh();
      return;
    }
    this.record();
    this.isolated = new Set(this.entries.filter((e) => this.values[e.key]?.hidden).map((e) => e.key));
    const keep = new Set([...this.selected, ...this.selected.flatMap(ancestors), ...leaves(this.selected)]);
    this.values = { ...this.values };
    for (const e of this.entries)
      this.values[e.key] = {
        ...this.values[e.key],
        hidden: !keep.has(e) && !ancestors(e).some((p) => this.selected.includes(p)),
      };
    this.refresh();
  }
  private showAll() {
    this.patch(this.entries, { hidden: false });
    this.isolated = undefined;
  }
  private matches(e: Entry) {
    return e.path.join("/").toLowerCase().includes(this.search.value.trim().toLowerCase());
  }

  private renderTree(reveal?: Entry) {
    const scroll = this.tree.scrollTop;
    const rows = document.createDocumentFragment();
    let active: HTMLElement | undefined;
    const searching = !!this.search.value.trim();
    const results = new Set<Entry>();
    if (searching)
      for (const e of this.entries)
        if (this.matches(e)) {
          results.add(e);
          for (const p of ancestors(e)) results.add(p);
        }
    const visit = (e: Entry) => {
      if (searching && !results.has(e)) return;
      const line = el("div", "sc-node");
      let hash = 0;
      for (const c of e.path[0]) hash = (hash * 31 + c.charCodeAt(0)) >>> 0;
      line.style.setProperty(
        "--tag",
        "var(--sc-" + ["accent", "amber", "blue", "rose", "violet", "green"][hash % 6] + ")",
      );
      line.dataset.kind = e.children.length ? "group" : "mesh";
      line.style.paddingLeft = 4 + Math.min(6, e.path.length - 1) * 13 + "px";
      line.setAttribute("aria-selected", String(this.selected.includes(e)));
      line.dataset.dim = String(!this.visible(e));
      const open = searching || this.expanded.has(e.key);
      const expand = button(
        e.children.length ? (open ? "▾" : "▸") : "·",
        () => {
          if (open) this.expanded.delete(e.key);
          else this.expanded.add(e.key);
          this.renderTree();
        },
        "그룹 펼치기 또는 접기",
      );
      expand.disabled = !e.children.length;
      const name = button(e.name, () => {}, e.path.join(" / "));
      name.classList.add("sc-name");
      name.onclick = (ev) => {
        if (this.lastTreeClick?.key === e.key && performance.now() - this.lastTreeClick.time < 400 && !ev.ctrlKey)
          this.focus();
        else this.select(e, ev.ctrlKey);
        this.lastTreeClick = { key: e.key, time: performance.now() };
      };

      const eye = iconButton(this.visible(e) ? "숨기기" : "표시", this.visible(e) ? "eye" : "eyeOff");
      eye.onclick = () =>
        this.visible(e) ? this.patch([e], { hidden: true }) : this.patch([e, ...ancestors(e)], { hidden: false });
      const lock = iconButton(this.locked(e) ? "선택 잠금 해제" : "선택 잠금", this.locked(e) ? "lock" : "unlock");
      lock.onclick = () => this.patch([e], { locked: !this.locked(e) });
      lock.disabled = ancestors(e).some((p) => this.values[p.key]?.locked);
      line.oncontextmenu = (ev) => {
        ev.preventDefault();
        if (!this.selected.includes(e)) this.select(e);
        this.context(ev);
      };
      line.append(expand, name, eye, lock);
      rows.append(line);
      if (e === reveal) active = line;
      if (open) e.children.forEach(visit);
    };
    this.entries.filter((e) => !e.parent).forEach(visit);
    this.tree.replaceChildren(rows);
    this.tree.scrollTop = scroll;
    active?.scrollIntoView({ block: "nearest" });
    this.count.textContent =
      this.entries.filter((e) => e.original.length).length + "개 부품 · " + this.selected.length + "개 선택";
  }

  private context(ev: MouseEvent) {
    this.menu?.remove();
    const box = (this.menu = el("div", "sc-menu"));
    const parts = leaves(this.selected);
    const item = (label: string, run: () => void) =>
      box.append(
        button(label, () => {
          box.remove();
          run();
        }),
      );
    item("선택 항목에 시점 맞춤", () => this.focus());
    item("숨기기", () => this.patch(this.selected, { hidden: true }));
    item(this.isolated ? "격리 해제" : "선택 항목만 표시", () => this.isolate());
    item("모두 표시", () => this.showAll());
    item("반투명으로 보기", () => this.patch(parts, { opacity: 0.2 }));
    const lock = !this.selected.every((e) => this.locked(e));
    item(lock ? "선택 잠금" : "선택 잠금 해제", () => this.patch(this.selected, { locked: lock }));
    const [entry] = this.selected;
    const indices = declarations(this.editor.value, entry.name);
    if (indices.length)
      indices.forEach((start, i) =>
        item(indices.length > 1 ? "코드에서 찾기 " + (i + 1) : "코드에서 찾기", () =>
          this.showCode?.(start, entry.name.length),
        ),
      );
    item("변경한 속성 초기화", () => {
      this.record();
      this.values = { ...this.values };
      for (const e of [...this.selected, ...parts]) delete this.values[e.key];
      this.refresh();
    });
    this.tree.closest(".sculta")!.append(box);
    box.style.left = Math.min(ev.clientX, innerWidth - box.offsetWidth) + "px";
    box.style.top = Math.min(ev.clientY, innerHeight - box.offsetHeight) + "px";
  }

  inspect() {
    const d = this.details;
    d.replaceChildren();
    const [e] = this.selected;
    if (!e) {
      d.append(
        el("p", "", "장면이나 Hierarchy에서 부품을 선택하세요."),
        button("모두 표시", () => this.showAll()),
      );
      return;
    }
    const parts = leaves(this.selected);
    d.append(
      el("strong", "", this.selected.length === 1 ? e.name : this.selected.length + "개 선택"),
      el("p", "", this.selected.length === 1 ? e.path.slice(0, -1).join(" / ") : ""),
      el("p", "", e.children.length ? "그룹 · " + parts.length + "개 부품" : "Mesh"),
    );
    const check = (label: string, values: boolean[], run: (v: boolean) => void) => {
      const c = input("checkbox", label);
      c.checked = values.every(Boolean);
      c.indeterminate = !c.checked && values.some(Boolean);
      c.onchange = () => run(c.checked);
      return c;
    };
    d.append(
      row(
        "표시",
        check(
          "표시",
          this.selected.map((p) => this.visible(p)),
          (v) => this.patch(v ? [...this.selected, ...this.selected.flatMap(ancestors)] : this.selected, { hidden: !v }),
        ),
        el("span", "", "선택 잠금"),
        check(
          "선택 잠금",
          this.selected.map((p) => this.locked(p)),
          (v) => this.patch(this.selected, { locked: v }),
        ),
      ),
    );
    const mats = parts.flatMap((p) => (p.copies ?? p.original).map(appearance));
    if (!mats.length) return;
    transformPanel(
      d,
      this.selected,
      this.values,
      this.viewer.stage,
      this.world,
      this.unit,
      UNIT_MM[this.unit],
      (world) => {
        this.world = world;
        this.refresh();
      },
      (values, record, finish) => {
        if (record) this.record();
        this.values = values;
        if (finish) this.refresh();
        else {
          for (const entry of this.selected) place(entry, values[entry.key] ?? {});
          this.viewer.stage.requestRender();
        }
      },
    );
    d.append(el("h3", "", "Material"), el("p", "", parts.length === 1 ? parts[0].original[0].name : "일괄 변경"));
    const slider = (key: "opacity" | "roughness" | "metalness", label: string) => {
      const range = input("range", label),
        output = el("output");
      const value = Math.round((mats[0][key] ?? 0) * 100);
      range.value = String(value);
      paintRange(range);
      range.dataset.tone = key;
      output.textContent = mats.every((m) => m[key] === mats[0][key]) ? value + "%" : "혼합";
      range.classList.toggle("sc-mixed", output.textContent === "혼합");
      range.setAttribute("aria-valuetext", output.textContent);
      let started = false;
      range.oninput = () => {
        if (!started) this.record();
        started = true;
        output.textContent = range.value + "%";
        range.classList.remove("sc-mixed");
        paintRange(range);
        range.setAttribute("aria-valuetext", output.textContent);
        this.patch(parts, { [key]: Number(range.value) / 100 }, true);
      };
      range.onchange = () => {
        started = false;
      };
      d.append(row(label, range, output));
    };
    slider("opacity", "불투명도");
    const color = input("color", "색상"),
      hex = input("text", "HEX");
    color.value = mats[0].color;
    if (mats.every((m) => m.color === mats[0].color)) hex.value = color.value;
    else hex.placeholder = "혼합";
    let picking = false;
    color.oninput = () => {
      if (!picking) this.record();
      picking = true;
      hex.value = color.value;
      this.patch(parts, { color: color.value }, true);
    };
    color.onchange = () => {
      picking = false;
    };
    hex.onchange = () => {
      const value = hex.value.trim().replace(/^#/, "");
      if (/^[a-f\d]{6}$/i.test(value)) this.patch(parts, { color: "#" + value });
      else this.inspect();
    };
    d.append(row("색상", color, hex));
    slider("metalness", "Metallic");
    slider("roughness", "Roughness");
    d.append(
      row(
        "Wireframe",
        check(
          "Wireframe",
          mats.map((m) => !!m.wireframe),
          (v) => this.patch(parts, { wireframe: v }),
        ),
      ),
      button("기본 재질 복원", () =>
        this.patch(parts, {
          color: undefined,
          opacity: undefined,
          roughness: undefined,
          metalness: undefined,
          wireframe: undefined,
        }),
      ),
    );
    const box = bounds(parts, this.viewer.stage.displayToWorld.clone().invert());
    const fmt = (v: Vector3) =>
      v
        .toArray()
        .map((n) => +(n / UNIT_MM[this.unit]).toFixed(2))
        .join(" × ");
    d.append(
      el("h3", "", "Geometry · " + this.unit),
      el("p", "", "크기 " + fmt(box.getSize(new Vector3()))),
      el("p", "", "중심 " + fmt(box.getCenter(new Vector3()))),
    );
    let vertices = 0,
      triangles = 0;
    for (const part of parts) {
      const g = (part.object as Mesh).geometry;
      vertices += g.attributes.position.count;
      triangles += (g.index ?? g.attributes.position).count / 3;
    }
    const stats = parts.length === 1 && parts[0].stable ? this.stats[parts[0].name] : undefined;
    d.append(
      el(
        "p",
        "",
        "정점 " +
          (stats?.verts ?? vertices).toLocaleString() +
          " · 삼각형 " +
          (stats?.tris ?? triangles).toLocaleString(),
      ),
    );
    if (stats) {
      if (stats.volume != null)
        d.append(el("p", "", "원본 부피 " + stats.volume.toLocaleString() + " " + this.unit + "³"));
      if (stats.surface_area != null)
        d.append(el("p", "", "원본 표면적 " + stats.surface_area.toLocaleString() + " " + this.unit + "²"));
      if (stats.watertight != null) d.append(el("p", "", "Watertight · " + (stats.watertight ? "예" : "아니요")));
    }
  }
}
