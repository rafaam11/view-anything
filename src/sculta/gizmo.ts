import { Group, Matrix4, Quaternion } from "three";
import { TransformControls } from "three/addons/controls/TransformControls.js";
import type { SceneEditor } from "./scene-editor";
import { applyDelta, targets } from "./transform";
import { center, type Values } from "./scene-state";
import { iconButton } from "../ui/icons";
import { el } from "./ui";

export class Gizmo {
  private pivot = new Group();
  private tool: TransformControls;
  private mode = "Q";
  private buttons = new Map<string, HTMLButtonElement>();
  private before?: Values;
  private start = new Matrix4();
  private enabled = false;
  constructor(
    private editor: SceneEditor,
    model: HTMLElement,
  ) {
    const { stage, tools } = editor.viewer;
    const tool = (this.tool = new TransformControls(stage.viewCamera, stage.canvas));
    tool.setSize(0.8);
    stage.scene.add(this.pivot, tool.getHelper());
    const panel = el("div", "sc-tools");
    for (const [key, label, icon] of [
      ["Q", "탐색", "hand"],
      ["W", "이동", "move3d"],
      ["E", "회전", "rotate"],
      ["R", "크기 조절", "scale3d"],
    ] as const) {
      const b = iconButton(label, icon, key);
      b.onclick = () => this.activate(key);
      b.setAttribute("aria-label", label);
      b.dataset.key = key;
      panel.append(b);
      this.buttons.set(key, b);
    }
    model.append(panel);
    this.activate("Q");
    tool.addEventListener("change", () => stage.requestRender());
    tool.addEventListener("mouseDown", () => {
      this.enabled = stage.controls.enabled;
      stage.controls.enabled = false;
      tools.cancelClick();
      this.before = editor.values;
      this.pivot.updateMatrixWorld();
      this.start.copy(this.pivot.matrixWorld).invert();
    });
    tool.addEventListener("objectChange", () => {
      if (!this.before) return;
      this.pivot.updateMatrixWorld();
      const delta = this.pivot.matrixWorld.clone().multiply(this.start);
      if (Math.abs(delta.determinant()) < 1e-9) return;
      const next = { ...this.before };
      for (const e of targets(editor.selected))
        next[e.key] = { ...next[e.key], transform: applyDelta(e, this.before, delta) };
      editor.applyDrag(next);
    });
    tool.addEventListener("mouseUp", () => this.finish(false));
    stage.canvas.addEventListener("pointercancel", () => this.finish(true));
    window.addEventListener("blur", () => this.finish(true));
    window.addEventListener("pagehide", () => tool.dispose(), { once: true });
  }

  finish(cancel: boolean) {
    if (!this.before) return;
    const original = this.before;
    this.before = undefined;
    this.editor.viewer.stage.controls.enabled = this.enabled;
    if (cancel) {
      this.tool.reset();
      this.tool.dragging = false;
      this.editor.values = original;
    } else if (original !== this.editor.values) this.editor.record(original);
    this.editor.refresh();
  }

  handle(key: string) {
    if (this.before) {
      if (key === "Escape") this.finish(true);
      return true;
    }
    if (!this.buttons.has(key)) return false;
    this.activate(key);
    return true;
  }
  private activate(key: string) {
    this.mode = key;
    for (const [k, b] of this.buttons) b.setAttribute("aria-pressed", String(k === key));
    this.sync();
  }
  camera() {
    if (this.tool.camera !== this.editor.viewer.stage.viewCamera) this.tool.camera = this.editor.viewer.stage.viewCamera;
  }
  sync() {
    if (this.before) return;
    const selection = targets(this.editor.selected);
    if (this.mode === "Q" || !selection.some((e) => e.object.visible)) {
      this.tool.detach();
      return;
    }
    const stage = this.editor.viewer.stage;
    this.pivot.position.copy(center(selection));
    this.pivot.quaternion.setFromRotationMatrix(stage.displayToWorld);
    if (!this.editor.world && selection.length === 1) {
      const parent = selection[0].object.parent!;
      this.pivot.quaternion.premultiply(parent.getWorldQuaternion(new Quaternion()));
    }
    this.pivot.scale.setScalar(1);
    this.pivot.updateMatrixWorld();
    this.tool.setSpace("local");
    this.tool.setMode(this.mode === "W" ? "translate" : this.mode === "E" ? "rotate" : "scale");
    this.tool.attach(this.pivot);
    stage.requestRender();
  }
}
