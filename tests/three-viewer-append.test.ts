// @vitest-environment happy-dom
// ThreeViewer with a fake stage: append queue, remove/abort, visibility, retry rules.
import { beforeEach, expect, test, vi } from "vitest";

const titles: string[] = [];
const png = vi.hoisted(() => ({ saveDialog: vi.fn(async (_o: unknown): Promise<string | null> => null), writeFileRaw: vi.fn(async (_p: string, _d: Uint8Array) => {}), alert: vi.fn(async (_t: string) => {}) }));
vi.mock("../src/platform", () => ({
  platform: {
    assetUrl: (p: string) => "asset://" + p,
    readFileRaw: async () => new ArrayBuffer(0),
    setWindowTitle: async (t: string) => void titles.push(t),
    saveDialog: png.saveDialog,
    writeFileRaw: png.writeFileRaw,
    alert: png.alert,
  },
}));

type Loader = (path: string, signal?: AbortSignal) => Promise<unknown>;
let loadImpl: Loader;
vi.mock("../src/three/load", () => ({
  parseGltfBytes: () => loadImpl("generated"),
  loadMeshFile: (path: string, _f: string, _p: unknown, signal?: AbortSignal) => loadImpl(path, signal),
  loadGltfFile: (path: string, _p: unknown, signal?: AbortSignal) => loadImpl(path, signal),
}));

const exported = vi.hoisted(() => ({ exportHtml: vi.fn(async (_o: unknown): Promise<string | null> => "D:/out/scene.html") }));
vi.mock("../src/three/export/export-html", () => exported);

// Geometry jobs run inline (no worker in happy-dom).
vi.mock("../src/three/geometry-worker", () => ({ workerRunner: () => undefined }));

import { canRetryCoarser, ThreeViewer } from "../src/three/viewer";
import { Banner } from "../src/three/core/banner";
import { Group, Matrix4, PerspectiveCamera } from "three";
import { RetryableCadError, type ParsedFile } from "../src/three/worker/protocol";
import type { Stage } from "../src/three/core/stage";
import type { Mesh, Object3D } from "three";

function parsed(): ParsedFile {
  return {
    tree: { meshes: [], children: [{ name: "A", meshes: [0], children: [] }, { name: "B", meshes: [1], children: [] }] },
    meshes: [0, 1].map(() => ({ name: "", positions: new Float32Array(9) })),
  };
}

function abortable(signal?: AbortSignal): Promise<never> {
  return new Promise((_, reject) => signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
}

let revealGate: Promise<void> | null;
let revealSignals: (AbortSignal | undefined)[];
function fakeStage() {
  // Enough of a stage for ViewTools: add/remove fire the change listeners like updateBounds does.
  const listeners: (() => void)[] = [];
  const content = new Group();
  const fire = () => listeners.forEach((fn) => fn());
  return {
    canvas: document.createElement("canvas"),
    content,
    overlay: new Group(),
    camera: new PerspectiveCamera(),
    controls: { mode: "arcball", setMode: vi.fn() },
    displayToWorld: new Matrix4(),
    onChange: vi.fn((fn: () => void) => void listeners.push(fn)),
    requestRender: vi.fn(),
    add: vi.fn((o: Object3D) => {
      content.add(o);
      fire();
    }),
    remove: vi.fn((o: Object3D) => {
      content.remove(o);
      fire();
    }),
    fitAll: vi.fn(),
    updateBounds: fire,
    setView: vi.fn(),
    setDisplay: vi.fn(),
    setObjectFrame: vi.fn(),
    setObjectVisible: vi.fn((o: Object3D, v: boolean) => void (o.visible = v)),
    reveal: vi.fn(async (_o: unknown, _s: unknown, _step: unknown, signal?: AbortSignal) => {
      revealSignals.push(signal);
      if (revealGate) await revealGate;
    }),
    snapshot: vi.fn(async () => new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" })),
  };
}

let stage: ReturnType<typeof fakeStage>;
let root: HTMLElement;
function make() {
  stage = fakeStage();
  root = document.createElement("div");
  document.body.append(root);
  return new ThreeViewer(stage as unknown as Stage, root);
}
const settle = async () => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const row = (id: string) => root.querySelector<HTMLElement>(`.va3d-node[data-id="${id}"]`);
const status = () => root.querySelector(".va3d-status")!.textContent;
const P = (name: string) => "D:\\m\\" + name;

beforeEach(() => {
  titles.length = 0;
  revealGate = null;
  revealSignals = [];
  loadImpl = async () => parsed();
});

test("generated GLB retains camera, rolls back failed uploads and disposes replaced geometry", async () => {
  const v = make();
  const { Mesh, BoxGeometry } = await import("three");
  const scene = () => new Group().add(new Mesh(new BoxGeometry()));
  const first = scene();
  const dispose = vi.spyOn((first.children[0] as Mesh).geometry, "dispose");
  const swap = () => v.replaceGenerated("part.sculta", new ArrayBuffer(0), new AbortController().signal);
  loadImpl = async () => first;
  await swap();
  expect(v.model.files[0]).toMatchObject({ sourceUnit: "m", sourceFrame: "yup-rh" });
  loadImpl = async () => scene();
  stage.reveal.mockRejectedValueOnce(new Error("upload"));
  await expect(swap()).rejects.toThrow("upload");
  expect(first.visible).toBe(true);
  expect(dispose).not.toHaveBeenCalled();
  await swap();
  expect(stage.fitAll).toHaveBeenCalledTimes(1);
  expect(dispose).toHaveBeenCalledOnce();
  expect(stage.content.children).toHaveLength(1);
  expect(v.objects.size).toBe(1);
});

test("accept takes 3D files (queued, one at a time) and returns the rest", async () => {
  const v = make();
  const started: string[] = [];
  let release!: () => void;
  const first = new Promise<void>((r) => (release = r));
  loadImpl = async (p) => {
    started.push(p);
    if (p.endsWith("a.stl")) await first;
    return parsed();
  };
  const left = v.accept([P("a.stl"), P("x.md"), P("b.STEP"), P("y.txt")], { newWindow: false });
  expect(left).toEqual([P("x.md"), P("y.txt")]);
  await settle();
  expect(started).toEqual([P("a.stl")]); // b waits for a
  expect(titles.at(-1)).toBe("a.stl 외 1개");
  release();
  await vi.waitFor(() => expect(v.model.files.map((f) => f.name)).toEqual(["a.stl", "b.STEP"]));
  expect(started).toEqual([P("a.stl"), P("b.STEP")]);
});

test("accept with newWindow takes nothing", () => {
  const v = make();
  expect(v.accept([P("a.stl"), P("x.md")], { newWindow: true })).toEqual([P("a.stl"), P("x.md")]);
});

test("removing a file during GPU upload aborts it, disposes it and leaves no status", async () => {
  const v = make();
  let release!: () => void;
  revealGate = new Promise<void>((r) => (release = r));
  const done = v.load(P("a.stl"));
  await vi.waitFor(() => expect(stage.reveal).toHaveBeenCalled());
  const id = v.model.files[0].id;
  const built = v.objects.get(id)!;
  const disposed = vi.spyOn((built.renderables[0] as Mesh).geometry, "dispose");
  row(id)!.querySelector<HTMLButtonElement>(".va3d-remove")!.click();
  expect(revealSignals[0]?.aborted).toBe(true);
  expect(v.model.files).toEqual([]);
  expect(v.objects.size).toBe(0);
  expect(stage.remove).toHaveBeenCalledWith(built.group);
  expect(disposed).toHaveBeenCalled();
  expect(row(id)).toBeNull();
  release();
  expect(await done).toBeNull();
  expect(status()).toBe("");
  expect(titles.at(-1)).toBe("view-anything");
});

test("an upload aborted by other means also disposes and removes the file", async () => {
  const v = make();
  let release!: () => void;
  revealGate = new Promise<void>((r) => (release = r));
  const done = v.load(P("a.stl"));
  await vi.waitFor(() => expect(stage.reveal).toHaveBeenCalled());
  const id = v.model.files[0].id;
  const group = v.objects.get(id)!.group;
  v.abortAll();
  release();
  expect(await done).toBeNull();
  expect(v.model.files).toEqual([]);
  expect(v.objects.size).toBe(0);
  expect(stage.remove).toHaveBeenCalledWith(group);
  expect(status()).toBe("");
});

test("removing a file that is still being read aborts its load", async () => {
  const v = make();
  let seen: AbortSignal | undefined;
  loadImpl = (_p, signal) => ((seen = signal), abortable(signal));
  const done = v.load(P("big.step"));
  await settle();
  const r = root.querySelector<HTMLElement>(".va3d-node.loading")!;
  expect(r).not.toBeNull();
  r.querySelector<HTMLButtonElement>(".va3d-remove")!.click();
  expect(seen?.aborted).toBe(true);
  expect(await done).toBeNull();
  expect(root.querySelector(".va3d-node")).toBeNull();
  expect(v.model.files).toEqual([]);
  expect(stage.add).not.toHaveBeenCalled();
  expect(root.querySelector<HTMLElement>(".va3d-banner")!.hidden).toBe(true);
});

test("removing a queued file before it starts skips its load", async () => {
  const v = make();
  const started: string[] = [];
  let release!: () => void;
  const first = new Promise<void>((r) => (release = r));
  loadImpl = async (p) => {
    started.push(p);
    if (p.endsWith("a.stl")) await first;
    return parsed();
  };
  v.accept([P("a.stl"), P("b.stl")], { newWindow: false });
  await settle();
  const queued = [...root.querySelectorAll<HTMLElement>(".va3d-node.loading")].at(-1)!;
  queued.querySelector<HTMLButtonElement>(".va3d-remove")!.click();
  release();
  await vi.waitFor(() => expect(v.model.files.map((f) => f.name)).toEqual(["a.stl"]));
  await settle();
  expect(started).toEqual([P("a.stl")]);
  expect(titles.at(-1)).toBe("a.stl");
});

test("the eye hides the node's object through the stage and updates the model", async () => {
  const v = make();
  await v.load(P("a.stl"));
  const id = v.model.files[0].id;
  const child = `${id}/1`;
  row(child)!.querySelector<HTMLButtonElement>(".va3d-eye")!.click();
  expect(v.model.files[0].root.children[1].visible).toBe(false);
  expect(stage.setObjectVisible).toHaveBeenLastCalledWith(v.objects.get(id)!.nodes.get(child), false);
});

test("window title: one file is its name, more is '<first> 외 N개'", async () => {
  const v = make();
  await v.load(P("a.stl"));
  expect(titles.at(-1)).toBe("a.stl");
  await v.load(P("b.stl"));
  await v.load(P("c.stl"));
  expect(titles.at(-1)).toBe("a.stl 외 2개");
  v.remove(v.model.files[0].id);
  expect(titles.at(-1)).toBe("b.stl 외 1개");
});

test("coarser retry is offered only when a coarser setting exists", () => {
  expect(canRetryCoarser(new RetryableCadError("oom", 1000, 5))).toBe(true);
  expect(canRetryCoarser(new RetryableCadError("oom", 1000, 6))).toBe(false); // already at the cap
  expect(canRetryCoarser(new RetryableCadError("oom"))).toBe(false); // size unknown
  expect(canRetryCoarser(new Error("oom"))).toBe(false);
});

test("a worker crash at the cap shows no retry button", async () => {
  const v = make();
  loadImpl = async () => {
    throw new RetryableCadError("worker failed", 1000, 6);
  };
  await v.load(P("a.step"));
  const banner = root.querySelector<HTMLElement>(".va3d-banner")!;
  expect(banner.hidden).toBe(false);
  expect(banner.dataset.kind).toBe("error");
  expect(banner.querySelector(".va3d-banner-action")).toBeNull();
  expect(v.model.files).toEqual([]);
  expect(root.querySelector(".va3d-node")).toBeNull();
});

test("banner text is capped", () => {
  const b = new Banner();
  b.show("x".repeat(5000));
  const text = b.root.querySelector("span")!.textContent!;
  expect(text.length).toBeLessThanOrEqual(301);
  expect(text.endsWith("…")).toBe(true);
});

test("toolbar coordinate dropdowns set the display preset and unit (default Z-up RH, mm)", () => {
  make();
  const frame = root.querySelector<HTMLSelectElement>(".va3d-toolbar select.va3d-display-frame")!;
  const unit = root.querySelector<HTMLSelectElement>(".va3d-toolbar select.va3d-display-unit")!;
  expect(frame.value).toBe("zup-rh");
  expect(unit.value).toBe("mm");
  // Closed select stays short; the full description is the option title and the tooltip.
  expect([...frame.options].map((o) => o.textContent)).toEqual(["Z-up RH", "Y-up RH", "ROS", "Y-up LH", "Z-up LH"]);
  expect(frame.options[0].title).toBe("Z-up 오른손 (CATIA/NX/Creo/STEP)");
  expect(frame.title).toContain("Z-up 오른손 (CATIA/NX/Creo/STEP)");
  expect([...unit.options].map((o) => o.textContent)).toEqual(["mm", "cm", "m", "inch"]);
  frame.focus();
  frame.value = "yup-lh";
  frame.dispatchEvent(new Event("change"));
  expect(stage.setDisplay).toHaveBeenLastCalledWith("yup-lh", "mm");
  expect(document.activeElement).not.toBe(frame); // blurred: F and 1-7 reach the stage again
  expect(frame.title).toContain("Unity");
  unit.value = "m";
  unit.dispatchEvent(new Event("change"));
  expect(stage.setDisplay).toHaveBeenLastCalledWith("yup-lh", "m");
});

test("files are added with their source frame; STEP/IGES are fixed to mm, others as-is", async () => {
  const v = make();
  await v.load(P("a.stl"));
  await v.load(P("b.igs"));
  expect(v.model.files.map((f) => [f.sourceFrame, f.sourceUnit])).toEqual([["as-is", "as-is"], ["as-is", "mm"]]);
  expect(stage.add.mock.calls.map((c) => c[2])).toEqual([{ frame: "as-is", unit: "as-is" }, { frame: "as-is", unit: "mm" }]);
});

test("the ⋯ menu changes a file's source frame through the stage and fits", async () => {
  const v = make();
  const id = (await v.load(P("a.stl")))!;
  stage.fitAll.mockClear();
  v.setFileFrame(id, { frame: "yup-rh", unit: "in" });
  expect(v.model.files[0]).toMatchObject({ sourceFrame: "yup-rh", sourceUnit: "in" });
  expect(stage.setObjectFrame).toHaveBeenCalledWith(v.objects.get(id)!.group, { frame: "yup-rh", unit: "in" });
  // STEP keeps mm whatever is asked.
  const sid = (await v.load(P("b.step")))!;
  v.setFileFrame(sid, { frame: "zup-lh", unit: "m" });
  expect(v.model.files[1]).toMatchObject({ sourceFrame: "zup-lh", sourceUnit: "mm" });
});

test("removing files updates dimensions and totals at once; removing the last clears the line", async () => {
  const v = make();
  await v.load(P("a.stl"));
  await v.load(P("b.stl"));
  const dims = () => root.querySelector(".va3d-dims")!.textContent;
  expect(dims()).toMatch(/^전체 .* · 삼각형 4$/);
  const [a, b] = v.model.files.map((f) => f.id);
  row(a)!.querySelector<HTMLButtonElement>(".va3d-remove")!.click();
  expect(dims()).toMatch(/^전체 /);
  expect(dims()).not.toContain("삼각형"); // one file left: its count is in the load status
  expect(v.tools.selected).toBeNull();
  row(b)!.querySelector<HTMLButtonElement>(".va3d-remove")!.click();
  expect(dims()).toBe("");
  expect(status()).toBe("");
});

test("removing the file that holds the selection clears it (panel included)", async () => {
  const v = make();
  await v.load(P("a.stl"));
  const id = v.model.files[0].id;
  v.tools.select(`${id}/0`);
  expect(root.querySelector(".va3d-node.selected")).not.toBeNull();
  row(id)!.querySelector<HTMLButtonElement>(".va3d-remove")!.click();
  expect(v.tools.selected).toBeNull();
  expect(root.querySelector(".va3d-dims")!.textContent).toBe("");
});

test("menubar: the shared file menu dispatches app events; no update item, no bottom view button", async () => {
  const v = make();
  expect(root.querySelector(".va3d-view-button")).toBeNull();
  expect(root.querySelector(".va3d-bottom .va3d-view-controls")).toBeNull();
  const titles = [...root.querySelectorAll<HTMLButtonElement>(".va3d-menubar .va3d-menu-title")];
  expect(titles.map((t) => t.textContent)).toEqual(["파일", "보기"]);
  const events: unknown[] = [];
  const onOpen = (e: Event) => events.push((e as CustomEvent).detail);
  window.addEventListener("va:open", onOpen);
  titles[0].click();
  const items = () => [...root.querySelectorAll<HTMLButtonElement>(".va3d-menu:not([hidden]) .va3d-menu-item")];
  expect(items().map((b) => b.querySelector(".va3d-menu-label")!.textContent)).toEqual(["열기…", "텍스트로 열기…", "장면에 추가…", "HTML로 내보내기…", "화면을 PNG로 저장…"]);
  items()[0].click();
  titles[0].click();
  items()[1].click();
  titles[0].click();
  items()[2].click();
  window.removeEventListener("va:open", onOpen);
  expect(events).toEqual([null, { text: true }, { append: true }]);
  // The 보기 menu holds the display mode / section controls and the panel toggle.
  titles[1].click();
  const view = root.querySelector<HTMLElement>(".va3d-menu:not([hidden])")!;
  expect(view.querySelector(".va3d-view-controls")).not.toBeNull();
  const panelToggle = view.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]')!;
  const panel = root.querySelector(".va3d-panel")!;
  const wasCollapsed = panel.classList.contains("collapsed");
  panelToggle.click();
  expect(panel.classList.contains("collapsed")).toBe(!wasCollapsed);
  v.menubar.close();
});

test("export refuses while files load, and with nothing visible; Ctrl+Shift+E runs it", async () => {
  const v = make();
  revealGate = new Promise(() => {}); // the first file never finishes loading
  void v.load(P("a.stl"));
  await settle();
  await v.exportHtml();
  expect(root.querySelector(".va3d-banner")!.textContent).toContain("불러오는 중에는 내보낼 수 없습니다");
  expect(root.querySelector<HTMLElement>(".va3d-banner")!.dataset.kind).toBe("info"); // a refusal, nothing failed
  const spy = vi.spyOn(v, "exportHtml").mockResolvedValue();
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyE", key: "E", ctrlKey: true, shiftKey: true }));
  expect(spy).toHaveBeenCalledOnce();
  spy.mockRestore();
  const empty = make();
  await empty.exportHtml();
  expect(root.querySelector(".va3d-banner")!.textContent).toContain("내보낼 표시 중인 모델이 없습니다");
});

test("a finished HTML export says so in a toast; a cancelled one says nothing", async () => {
  document.querySelector(".va-toast")?.remove(); // an earlier test may still show one
  const v = make();
  await v.load(P("a.stl"));
  await settle();
  exported.exportHtml.mockResolvedValueOnce(null);
  await v.exportHtml();
  expect(document.querySelector(".va-toast:not([hidden])")).toBeNull();
  await v.exportHtml();
  expect(exported.exportHtml).toHaveBeenCalledTimes(2);
  expect(document.querySelector(".va-toast:not([hidden])")?.textContent).toBe("HTML로 내보냈습니다");
});

/**
 * Disposal check (no WebGL in node, so no renderer.info.memory): every geometry, material and
 * texture a file brings, plus its edge lines and BVHs, is disposed when the file is removed,
 * over repeated load/remove cycles of mixed formats.
 */
test("load + remove, repeated: every geometry, material, texture, edge line and BVH is released", async () => {
  const { BoxGeometry, Group: G, Mesh: M, MeshStandardMaterial, Texture } = await import("three");
  const v = make();
  v.tools.setMode("edges");
  const gltfScene = () => {
    const shared = new BoxGeometry();
    const textured = new MeshStandardMaterial({ map: new Texture(), normalMap: new Texture() });
    const part = new G();
    part.name = "part";
    part.add(new M(shared, textured), new M(shared, new MeshStandardMaterial()));
    return new G().add(part, new M(new BoxGeometry(2, 1, 1), textured));
  };
  for (let round = 0; round < 3; round++) {
    for (const [path, impl] of [
      [P("a.stl"), async () => parsed()],
      [P("b.glb"), async () => gltfScene()],
    ] as const) {
      loadImpl = impl;
      const id = await v.load(path);
      expect(id).not.toBeNull();
      const group = v.objects.get(id!)!.group;
      await vi.waitFor(() => {
        // Edge lines (inline jobs) on every mesh, BVHs prebuilt.
        group.traverse((o) => {
          if ((o as Mesh).isMesh && !o.userData.vaEdges) {
            expect(o.children.some((c) => c.userData.vaEdges)).toBe(true);
            expect((o as Mesh).geometry.boundsTree).toBeDefined();
          }
        });
      });
      const live = new Set<{ dispose(): void }>();
      const disposed = new Set<unknown>();
      const track = (r: { addEventListener(t: "dispose", f: () => void): void; dispose(): void }) => {
        if (live.has(r)) return;
        live.add(r);
        r.addEventListener("dispose", () => disposed.add(r));
      };
      const meshGeometries: Mesh["geometry"][] = [];
      group.traverse((o) => {
        const m = o as Mesh;
        if (!m.isMesh && !o.userData.vaEdges) return;
        track(m.geometry);
        if (o.userData.vaEdges) return; // the shared edge material lives as long as the viewer
        meshGeometries.push(m.geometry);
        for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
          track(mat);
          for (const value of Object.values(mat)) if (value && (value as { isTexture?: boolean }).isTexture) track(value as never);
        }
      });
      expect(live.size).toBeGreaterThanOrEqual(path.endsWith("glb") ? 8 : 5);
      row(id!)!.querySelector<HTMLButtonElement>(".va3d-remove")!.click();
      expect([...live].filter((r) => !disposed.has(r))).toEqual([]);
      for (const g of meshGeometries) {
        expect(g.boundsTree).toBeUndefined();
        expect(v.tools.modes.edgeCache.peek(g)).toBeUndefined();
      }
      expect(v.objects.size).toBe(0);
      expect(stage.content.children).toHaveLength(0);
    }
  }
});

test("파일 > 화면을 PNG로 저장 writes the snapshot where the user chose, and a cancel writes nothing", async () => {
  make();
  const open = () => {
    root.querySelector<HTMLButtonElement>(".va3d-menubar .va3d-menu-title")!.click();
    [...root.querySelectorAll<HTMLButtonElement>(".va3d-menu:not([hidden]) .va3d-menu-item")].find((b) => b.textContent?.includes("PNG"))!.click();
  };
  png.saveDialog.mockResolvedValueOnce(null);
  open(); await settle();
  expect(png.saveDialog).toHaveBeenLastCalledWith(expect.objectContaining({ defaultPath: "scene.png" }));
  expect(png.writeFileRaw).not.toHaveBeenCalled();
  png.saveDialog.mockResolvedValueOnce("D:\\out\\view.png");
  open(); await settle();
  expect(stage.snapshot).toHaveBeenCalledOnce();
  expect(png.writeFileRaw).toHaveBeenCalledWith("D:\\out\\view.png", new Uint8Array([1, 2, 3]));
  expect(document.querySelector(".va-toast:not([hidden])")?.textContent).toBe("PNG로 저장했습니다");
  expect(root.querySelector<HTMLElement>(".va3d-banner")!.hidden).toBe(true);
  png.saveDialog.mockResolvedValueOnce("D:/out/locked.png");
  png.writeFileRaw.mockRejectedValueOnce(new Error("denied"));
  open(); await settle();
  expect(png.alert).toHaveBeenCalledWith(expect.stringContaining("PNG로 저장하지 못했습니다"));
});
