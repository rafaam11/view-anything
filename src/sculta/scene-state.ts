import { Box3, Matrix4, Mesh, type MeshStandardMaterial, type Object3D, Vector3 } from "three";
import type { BuiltFile } from "../three/core/build-objects";
import type { DisplayMode } from "../three/core/display-modes";
import type { TreeNode } from "../three/core/scene-model";

export interface Changes {
  hidden?: boolean;
  locked?: boolean;
  opacity?: number;
  color?: string;
  metalness?: number;
  roughness?: number;
  wireframe?: boolean;
  transform?: number[];
}
export type Values = Record<string, Changes>;
export interface Entry {
  key: string;
  node: TreeNode;
  name: string;
  path: string[];
  stable: boolean;
  object: Object3D;
  parent?: Entry;
  children: Entry[];
  base: Matrix4;
  original: MeshStandardMaterial[];
  copies?: MeshStandardMaterial[];
}

export function indexScene(root: TreeNode, built: BuiltFile) {
  const all: Entry[] = [];
  const seen = new Map<string, Entry>();
  function visit(node: TreeNode, parent?: Entry) {
    const object = built.nodes.get(node.id)!;
    const name = String(object.userData.name ?? object.name);
    const path = [...(parent?.path ?? []), name];
    const key = JSON.stringify([object instanceof Mesh ? "part" : "group", ...path]);
    const material = object instanceof Mesh ? object.material : [];
    const entry: Entry = {
      node,
      key,
      path,
      parent,
      name: name || node.name,
      object,
      children: [],
      stable: !!name,
      base: object.matrix.clone(),
      original: Array.isArray(material) ? material : [material],
    };
    const prior = seen.get(key);
    if (prior) prior.stable = entry.stable = false;
    seen.set(key, entry);
    all.push(entry);
    entry.children = node.children.map((child) => visit(child, entry));
    return entry;
  }
  root.children.forEach((child) => visit(child));
  for (const entry of all) {
    if (entry.parent && !entry.parent.stable) entry.stable = false;
    if (!entry.stable) entry.key = crypto.randomUUID();
  }
  return all;
}

export function retain<T>(entries: Entry[], values: Record<string, T>) {
  return Object.fromEntries(
    entries.filter((e) => e.stable && values[e.key] !== undefined).map((e) => [e.key, values[e.key]]),
  );
}

export function ancestors(entry: Entry) {
  const chain: Entry[] = [];
  for (let p = entry.parent; p; p = p.parent) chain.push(p);
  return chain;
}

export function leaves(entries: Entry[]): Entry[] {
  const result = new Set<Entry>();
  function visit(entry: Entry) {
    if (entry.original.length) result.add(entry);
    entry.children.forEach(visit);
  }
  entries.forEach(visit);
  return [...result];
}

export function bounds(entries: Entry[], inverse = new Matrix4()) {
  const box = new Box3();
  for (const { object } of leaves(entries)) {
    if (!(object instanceof Mesh)) continue;
    object.updateWorldMatrix(true, false);
    if (!object.geometry.boundingBox) object.geometry.computeBoundingBox();
    box.union(
      object.geometry.boundingBox.clone().applyMatrix4(new Matrix4().multiplyMatrices(inverse, object.matrixWorld)),
    );
  }
  return box;
}

export function appearance(m: MeshStandardMaterial) {
  const base = m.userData.vaBase ?? m;
  return {
    color: "#" + m.color.getHexString(),
    opacity: base.opacity as number,
    wireframe: !!base.wireframe,
    roughness: m.roughness,
    metalness: m.metalness,
  };
}

export function applyMaterial(entry: Entry, changes: Changes, mode: DisplayMode) {
  if (!(entry.object instanceof Mesh)) return;
  if (!entry.copies) {
    if (
      changes.color == null &&
      changes.opacity == null &&
      changes.wireframe == null &&
      changes.roughness == null &&
      changes.metalness == null
    )
      return;
    entry.copies = entry.original.map((m) => {
      const copy = m.clone();
      copy.clippingPlanes = m.clippingPlanes;
      return copy;
    });
    entry.object.material = Array.isArray(entry.object.material) ? entry.copies : entry.copies[0];
  }
  entry.copies.forEach((m, i) => {
    const source = entry.original[i];
    const base = source.userData.vaBase ?? source;
    const opacity = changes.opacity ?? base.opacity;
    const transparent = changes.opacity == null ? base.transparent : opacity < 1;
    const depthWrite = changes.opacity == null ? base.depthWrite : !transparent;
    const wireframe = changes.wireframe ?? base.wireframe;
    if (m.userData.vaBase) Object.assign(m.userData.vaBase, { opacity, transparent, depthWrite, wireframe });
    const before = [m.transparent, m.wireframe].join();
    m.transparent = mode === "xray" || transparent;
    m.opacity = mode === "xray" ? 0.3 : opacity;
    m.depthWrite = mode !== "xray" && depthWrite;
    m.wireframe = mode === "wire" || wireframe;
    if (before !== [m.transparent, m.wireframe].join()) m.needsUpdate = true;
    if (changes.color) m.color.set(changes.color);
    else m.color.copy(source.color);
    m.metalness = changes.metalness ?? source.metalness;
    m.roughness = changes.roughness ?? source.roughness;
  });
}

export function restoreOriginals(entries: Entry[]) {
  for (const e of entries) {
    if (!e.copies || !(e.object instanceof Mesh)) continue;
    e.object.material = Array.isArray(e.object.material) ? e.original : e.original[0];
    e.copies.forEach((m) => m.dispose());
  }
}

export function place(entry: Entry, changes: Changes) {
  const matrix = entry.base.clone();
  if (changes.transform) matrix.premultiply(new Matrix4().fromArray(changes.transform));
  const o = entry.object;
  o.matrixAutoUpdate = false;
  o.matrix.copy(matrix);
  matrix.decompose(o.position, o.quaternion, o.scale);
  o.matrixWorldNeedsUpdate = true;
}

export function center(entries: Entry[]) {
  return bounds(entries).getCenter(new Vector3());
}
