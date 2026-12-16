import { expect, test } from "vitest";
import { BoxGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, Vector3 } from "three";
import { adoptGltfScene } from "../src/three/core/build-objects";
import { appearance, applyMaterial, place, indexScene, retain, restoreOriginals } from "../src/sculta/scene-state";
import { applyDelta, relative, targets } from "../src/sculta/transform";
import type { Stage } from "../src/three/core/stage";
import { parameters, replacement } from "../src/sculta/parameters";

test("metadata only changes the value span, including signed literals outside the slider range", () => {
  const code =
    '# @param label="카메라 축 위치" min=-330 max=-230 step=5 unit="mm"\r\ncam_z  =  -300   # mm\r\nnext = cam_z + 2';
  expect(parameters(code)[0].meta.label).toBe("카메라 축 위치");
  const r = replacement(code, "cam_z", -180)!;
  expect(code.slice(0, r.start) + r.text + code.slice(r.end)).toBe(code.replace("-300", "-180"));
  expect(parameters("x = 3")).toEqual([]);
});
test("ambiguous, malformed, calculated and enum assignments are protected", () => {
  for (const rhs of ["f(2)", "2 * 3", "1\nx = 2", "1e999", "true", "1.2.3"])
    expect(replacement("# @param\nx = " + rhs, "x", 3)).toBeUndefined();
  expect(replacement('# @param type="select" options="내장:20,브래킷:70"\nx = 20', "x", 70)?.text).toBe("70");
  expect(replacement('# @param type="bool"\nx = 1', "x", 2)).toBeUndefined();
});
function scene(...names: string[]) {
  const root = new Group(),
    g = new Group(),
    mat = new MeshStandardMaterial();
  g.name = "카메라";
  root.add(g);
  for (const name of names) {
    const m = new Mesh(new BoxGeometry(), mat);
    m.name = name;
    g.add(m);
  }
  const tree = adoptGltfScene(root, "file", "f3");
  return indexScene(tree.root, tree.built);
}
test("identity follows source path and name, never ambiguous duplicates or deleted parts", () => {
  const [, left, right] = scene("left", "right");
  const state = { [left.key]: { opacity: 0.2 }, [right.key]: { locked: true } };
  expect(retain(scene("right", "new", "left"), state)).toEqual(state);
  expect(retain(scene("left", "left"), state)).toEqual({});
  expect(retain(scene("right"), state)).toEqual({ [right.key]: { locked: true } });
});
test("a shared material is independent during edits and restored before disposal", () => {
  const entries = scene("left", "right");
  const [, a, b] = entries;
  expect(a.original[0]).toBe(b.original[0]);
  applyMaterial(a, { opacity: 0.2, color: "#123456" }, "solid");
  expect(appearance(a.copies![0])).toMatchObject({ opacity: 0.2, color: "#123456" });
  expect(appearance(b.original[0]).opacity).toBe(1);
  applyMaterial(a, {}, "solid");
  expect(a.copies![0].opacity).toBe(1);
  restoreOriginals(entries);
  expect((a.object as Mesh).material).toBe(b.original[0]);
});

test("world and local offsets account for the GLB metre scale, Z up, and a rotated parent", () => {
  const [group, part] = scene("part");
  const root = group.object.parent!;
  root.scale.setScalar(1000);
  group.object.rotation.y = Math.PI / 2;
  root.updateMatrixWorld(true);
  const stage = { displayToWorld: new Matrix4().makeRotationX(-Math.PI / 2) } as Stage;
  const transform = applyDelta(part, {}, new Matrix4().makeTranslation(30, 50, -40));
  const values = { [part.key]: { transform } };
  place(part, values[part.key]);
  root.updateMatrixWorld(true);
  expect(relative(part, values, stage, true, 1).fields[0].distanceTo(new Vector3(30, 40, 50))).toBeLessThan(1e-8);
  expect(relative(part, values, stage, false, 10).fields[0].length()).toBeCloseTo(Math.sqrt(50));
  expect(targets([part, group])).toEqual([group]);
});

test("two different groups can own a part with the same raw name", () => {
  const root = new Group();
  for (const name of ["왼쪽", "오른쪽"]) {
    const g = new Group(),
      m = new Mesh(new BoxGeometry(), new MeshStandardMaterial());
    g.name = name;
    m.userData.name = "카메라";
    m.name = "camera_" + name;
    g.add(m);
    root.add(g);
  }
  const tree = adoptGltfScene(root, "scene", "f1");
  const items = indexScene(tree.root, tree.built);
  expect(items[1].key).not.toBe(items[3].key);
  expect(items.every((item) => item.stable)).toBe(true);
});
