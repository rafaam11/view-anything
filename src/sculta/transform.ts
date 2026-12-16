import { Euler, Matrix4, Quaternion, Vector3 } from "three";
import { bounds, type Entry, type Values, ancestors } from "./scene-state";
import type { Stage } from "../three/core/stage";
import { button, el, input, row } from "./ui";

const deg = 180 / Math.PI;
const shift = (p: Vector3) => new Matrix4().makeTranslation(p.x, p.y, p.z);
const axis = new Matrix4().makeRotationX(-Math.PI / 2);
const inverse = (m: Matrix4) => m.clone().invert();

export function targets(selection: Entry[]) {
  return selection.filter((e) => !ancestors(e).some((parent) => selection.includes(parent)));
}

/** Map a delta in world mm back into the original glTF parent space. */
export function applyDelta(entry: Entry, before: Values, delta: Matrix4) {
  const parent = entry.object.parent!.matrixWorld;
  const prior = before[entry.key]?.transform;
  const local = inverse(parent).multiply(delta).multiply(parent);
  if (prior) local.multiply(new Matrix4().fromArray(prior));
  return local.toArray();
}

export function relative(entry: Entry, values: Values, stage: Stage, world: boolean, unit: number) {
  const o = entry.object;
  o.updateWorldMatrix(true, true);
  const parent = o.parent!.matrixWorld;
  const frame = world
    ? stage.displayToWorld.clone().scale(new Vector3().setScalar(unit))
    : parent
        .clone()
        .multiply(axis)
        .scale(new Vector3().setScalar(unit / 1000));
  const inv = inverse(frame);
  const delta = new Matrix4().fromArray(values[entry.key]?.transform ?? new Matrix4().elements);
  const worldDelta = parent.clone().multiply(delta).multiply(inverse(parent));
  const current = inv.clone().multiply(worldDelta).multiply(frame);
  const origin = bounds([entry], inverse(current).multiply(inv)).getCenter(new Vector3());
  const actual = origin.clone().applyMatrix4(current);
  const q = new Quaternion(),
    scale = new Vector3();
  current.decompose(new Vector3(), q, scale);
  const rotation = new Euler().setFromQuaternion(q, "XYZ");
  const fields = [actual.clone().sub(origin), new Vector3(rotation.x, rotation.y, rotation.z).multiplyScalar(deg), scale];
  return { fields, frame, origin };
}

export function transformPanel(
  host: HTMLElement,
  selected: Entry[],
  values: Values,
  stage: Stage,
  world: boolean,
  units: string,
  unit: number,
  space: (world: boolean) => void,
  commit: (v: Values, record: boolean, finish: boolean) => void,
) {
  const entries = targets(selected);
  const refs = entries.map((e) => relative(e, values, stage, world, unit));
  const toggle = button(world ? "World" : "Local", () => space(!world), "좌표 기준 전환");
  const head = el("h3", "sc-transform", "상대 Transform · " + units);
  head.append(toggle);
  host.append(head);
  const change = (kind: number, index: number, value: number, record: boolean, finish: boolean, increment = false) => {
    const next = { ...values };
    entries.forEach((entry, i) => {
      const { fields, frame, origin } = refs[i];
      const [pos, rot, size] = fields.map((v) => v.clone());
      const v = [pos, rot, size][kind];
      if (index < 0) v.setScalar(kind === 2 ? 1 : 0);
      else v.setComponent(index, value + (increment ? v.getComponent(index) : 0));
      if (Math.min(size.x, size.y, size.z) < 0.0001) return;
      const r = new Quaternion().setFromEuler(new Euler(rot.x / deg, rot.y / deg, rot.z / deg));
      const transform = new Matrix4().compose(pos.add(origin), r, size).multiply(shift(origin.clone().negate()));
      const parent = entry.object.parent!.matrixWorld;
      const m = inverse(parent).multiply(frame).multiply(transform).multiply(inverse(frame)).multiply(parent);
      next[entry.key] = { ...values[entry.key], transform: m.toArray() };
    });
    commit(next, record, finish);
  };
  ["위치", "회전 °", "배율"].forEach((label, kind) => {
    const line = row(label);
    for (let i = 0; i < 3; i++) {
      const axisName = "XYZ"[i];
      const holder = el("label", "sc-number");
      const drag = el("span", "", axisName);
      drag.dataset.axis = String(i);
      const box = input("number", label + " " + axisName);
      const start = refs[0].fields[kind].getComponent(i);
      box.step = "any";
      if (refs.every((r) => Math.abs(r.fields[kind].getComponent(i) - start) < 1e-6))
        box.value = String(+start.toFixed(5));
      else box.placeholder = "혼합";
      box.onchange = () => {
        if (box.value && Number.isFinite(box.valueAsNumber) && (kind !== 2 || box.valueAsNumber >= 0.0001))
          change(kind, i, box.valueAsNumber, true, true);
        else space(world);
      };
      let x = 0,
        moved = false;
      drag.onpointerdown = (e) => {
        e.preventDefault();
        drag.setPointerCapture(e.pointerId);
        x = e.clientX;
        moved = false;
      };
      drag.onpointermove = (e) => {
        if (!drag.hasPointerCapture(e.pointerId)) return;
        const amount = (e.clientX - x) * (kind === 2 ? 0.01 : kind === 1 ? 0.5 : 1 / unit) * (e.shiftKey ? 0.1 : 1);
        box.value = String(+(start + amount).toFixed(5));
        change(kind, i, amount, !moved, false, true);
        moved = true;
      };
      drag.onlostpointercapture = () => {
        if (moved) space(world);
      };
      holder.append(drag, box);
      line.append(holder);
    }
    line.append(button("↺", () => change(kind, -1, 0, true, true), label + " 초기화"));
    host.append(line);
  });
}
