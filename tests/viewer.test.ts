// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { platform } from "../src/platform";
import { applyPreferences, DEFAULTS, preferences } from "../src/settings/preferences";

const disk = new Map<string, Uint8Array>();
/** Modification times for fileStat, for changes that keep the file's length. */
const stamps = new Map<string, number>();
/** When set, the next readFileRaw waits for it (simulates a slow focus re-read). */
let gate: Promise<void> | null = null;
/** Paths handed to readFileRaw, in order. */
const reads: string[] = [];
const enc = (s: string) => new TextEncoder().encode(s);
/** Writes like another program would: the time changes even when the length does not. */
const rewrite = (path: string, text: string) => {
  disk.set(path, enc(text));
  stamps.set(path, (stamps.get(path) ?? 0) + 1);
};

vi.mock("../src/platform", () => ({
  platform: {
    fileSize: async (p: string) => {
      const b = disk.get(p);
      if (!b) throw new Error("missing " + p);
      return b.length;
    },
    readFileRaw: async (p: string) => {
      reads.push(p);
      const g = gate;
      gate = null;
      if (g) await g;
      const b = disk.get(p);
      if (!b) throw new Error("missing " + p);
      return b.slice().buffer;
    },
    writeFile: async (p: string, d: Uint8Array) => void disk.set(p, d),
    writeFileChecked: async (p: string, expected: Uint8Array, d: Uint8Array) => {
      const current = disk.get(p);
      if (!current || String(current) !== String(expected)) return false;
      disk.set(p, d); return true;
    },
    saveDialog: async () => "D:\\q\\recovery.md",
    writeFileNew: async (p: string, d: Uint8Array) => { if (disk.has(p)) throw new Error("exists"); disk.set(p, d); },
    decodeCp949: async (b: Uint8Array) => new TextDecoder("euc-kr", { fatal: true }).decode(b),
    assetUrl: (a: string) => "asset://" + a,
    fileStat: async (p: string) => {
      const b = disk.get(p);
      if (!b) throw new Error("missing " + p);
      return { len: b.length, modified_ms: stamps.get(p) ?? 0 };
    },
    copyText: vi.fn(async () => {}),
    setWindowTitle: async () => {},
    confirm: vi.fn(async () => true),
    confirmDiscard: vi.fn(async () => true),
    confirmDanger: vi.fn(async () => false),
    notice: async () => {},
    alert: async () => {},
    onCloseRequested: async () => {},
    pathExists: async () => true,
    openExternal: vi.fn(async () => {}),
    openWithDefaultApp: async () => {},
  },
}));
const { openAs } = vi.hoisted(() => ({ openAs: vi.fn() }));
vi.mock("../src/view-mode", async (importOriginal) => ({ ...await importOriginal<typeof import("../src/view-mode")>(), openAs }));
// A save plan the splice cannot produce from the fixture editor: "FORCE-REWRITE" stands for a SpliceError.
vi.mock("../src/md/viewer-state", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/md/viewer-state")>();
  return {
    ...actual,
    planSave: (original: string, baseline: string, edited: string) =>
      edited.includes("FORCE-REWRITE") ? { kind: "rewrite", text: edited, reason: "test reason" } : actual.planSave(original, baseline, edited),
  };
});
/** When set, diagrams take until it resolves (simulates slow rendering). */
let mermaidGate: Promise<void> | null = null;
const mermaidRoots: HTMLElement[] = [];
let themeChanged = () => {};
vi.mock("../src/md/mermaid", () => ({
  renderMermaid: async (root: HTMLElement) => {
    mermaidRoots.push(root);
    if (mermaidGate) await mermaidGate;
  },
  watchTheme: (cb: () => void) => { themeChanged = cb; },
}));
const editorFixture = {
  createEditor: async (host: HTMLElement, md: string) => {
    host.dataset.testEditor = md;
    return { getMarkdown: () => host.dataset.testEditor!, destroy: () => {} };
  },
};

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

async function mount(path: string, text: string) {
  disk.set(path, enc(text));
  const { createViewer } = await import("../src/md/viewer");
  const viewer = createViewer(async () => editorFixture);
  const el = document.createElement("div");
  document.body.append(el);
  await viewer.mount(el, path);
  const toggle = el.querySelector<HTMLButtonElement>("button.md-mode-toggle")!;
  const article = el.querySelector("article")!;
  const editorHost = el.querySelector<HTMLElement>(".md-editor")!;
  return { el, toggle, article, editorHost };
}

beforeAll(async () => {
  // Preload the viewer and the (mocked) editor so the first test does not pay for module loading.
  await import("../src/md/viewer");
});

beforeEach(() => {
  gate = null;
  openAs.mockReset();
  vi.mocked(platform.confirmDiscard).mockClear();
  reads.length = 0;
  mermaidGate = null;
  mermaidRoots.length = 0;
  localStorage.clear();
  applyPreferences(DEFAULTS, false);
  vi.spyOn(window, "addEventListener");
});

afterEach(() => {
  const listener = vi.mocked(window.addEventListener);
  for (const [type, callback, options] of listener.mock.calls) {
    window.removeEventListener(type, callback, options);
  }
  listener.mockRestore();
  document.body.replaceChildren();
  disk.clear();
  stamps.clear();
});

test("an edit toggle during a focus re-read is queued, not dropped", async () => {
  const v = await mount("D:\\q\\a.md", "# one\n");
  let release!: () => void;
  gate = new Promise<void>((r) => (release = r));
  window.dispatchEvent(new Event("focus")); // starts the (slow) re-read
  await vi.waitFor(() => expect(reads).toContain("D:\\q\\a.md"));
  v.toggle.click(); // arrives while the re-read is in flight
  await settle();
  expect(v.editorHost.hidden).toBe(true);
  release();
  // The queued toggle then lazy-loads the editor module: wait for the outcome, not a tick count.
  await vi.waitFor(() => {
    expect(v.editorHost.hidden).toBe(false);
    expect(v.toggle.textContent).toBe("읽기");
  });
});

test("leaving edit mode onto a file that became read-only keeps the read-only state", async () => {
  const path = "D:\\q\\c.md";
  const v = await mount(path, "# old\n");
  v.toggle.click();
  await settle();
  disk.set(path, enc("a\r\nb\nc\n")); // mixed line endings -> read-only
  v.toggle.click();
  await settle();
  expect(v.toggle.textContent).toBe("편집");
  expect(v.toggle.disabled).toBe(true);
  expect(v.toggle.title).toContain("읽기 전용");
});

test("auto-repeated ctrl+e does not toggle", async () => {
  const v = await mount("D:\\q\\d.md", "# d\n");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "e", ctrlKey: true, repeat: true }));
  await settle();
  expect(v.editorHost.hidden).toBe(true);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "e", ctrlKey: true }));
  await settle();
  expect(v.editorHost.hidden).toBe(false);
});

test("leaving edit mode re-reads the file from disk before rendering", async () => {
  const path = "D:\\q\\b.md";
  const v = await mount(path, "# old\n");
  v.toggle.click();
  await settle();
  expect(v.toggle.textContent).toBe("읽기");
  v.editorHost.dataset.testEditor = "# edited but discarded\n"; // dirty -> confirm (mocked: discard)
  disk.set(path, enc("# changed by agent\n"));
  v.toggle.click();
  await settle();
  expect(v.toggle.textContent).toBe("편집");
  expect(v.article.textContent).toContain("changed by agent");
});

test("missing original is not recreated and edited markdown can be saved as a copy", async () => {
  const path = "D:\\q\\missing.md";
  disk.delete("D:\\q\\recovery.md");
  const v = await mount(path, "# old\n");
  v.toggle.click();
  await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
  expect(v.editorHost.dataset.testEditor).toBe("# old\n");
  v.editorHost.dataset.testEditor = "# new\n";
  disk.delete(path);
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true }));
  await settle();
  expect(disk.has(path)).toBe(false);
  const copy = [...v.el.querySelectorAll("button")].find(b => b.textContent === "다른 이름으로 저장…")!;
  copy.click(); await settle();
  expect(new TextDecoder().decode(disk.get("D:\\q\\recovery.md"))).toContain("new");
  expect(disk.has(path)).toBe(false);
});

const press = (init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { ctrlKey: true, bubbles: true, cancelable: true, ...init });
  window.dispatchEvent(event);
  return event;
};
const wheel = (target: Element, init: WheelEventInit) => {
  const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
  // happy-dom's WheelEvent lacks what a real one inherits from MouseEvent.
  Object.defineProperty(event, "ctrlKey", { value: !!init.ctrlKey });
  target.dispatchEvent(event);
  return event;
};
const openDialog = () => {
  const dialog = document.createElement("dialog");
  dialog.setAttribute("open", "");
  document.body.append(dialog);
  return dialog;
};
const panelOf = (el: Element) => el.querySelector<HTMLElement>(".va-find")!;
function search(el: Element, query: string) {
  const input = panelOf(el).querySelector("input")!;
  input.value = query;
  input.dispatchEvent(new Event("input"));
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true })); // skips the debounce
}

test("the size shortcuts stop at the limit instead of falling back to the default", async () => {
  applyPreferences({ mdSize: 23 }, false);
  await mount("D:\\q\\s.md", "# s\n");
  expect(press({ key: "=", code: "Equal" }).defaultPrevented).toBe(true);
  expect(preferences().mdSize).toBe(24);
  press({ key: "=", code: "Equal" });
  expect(preferences().mdSize).toBe(24);
  press({ key: "0", code: "Digit0" });
  expect(preferences().mdSize).toBe(16);
  press({ key: "-", code: "Minus" });
  expect(preferences().mdSize).toBe(15);
  expect(document.documentElement.style.getPropertyValue("--va-md-size")).toBe("15px");
  expect(JSON.parse(localStorage.getItem("va.preferences.v1")!).mdSize).toBe(15);
});

test("ctrl+wheel changes the size and keeps the webview from zooming; a plain wheel only scrolls", async () => {
  const v = await mount("D:\\q\\w.md", "# w\n");
  const root = v.el.querySelector(".md-root")!;
  expect(wheel(root, { deltaY: -100, ctrlKey: true }).defaultPrevented).toBe(true);
  expect(preferences().mdSize).toBe(17);
  wheel(root, { deltaY: 100, ctrlKey: true });
  expect(preferences().mdSize).toBe(16);
  expect(wheel(root, { deltaY: -100 }).defaultPrevented).toBe(false);
  expect(preferences().mdSize).toBe(16);
});

test("the size follows in edit mode too, but leaves an open dialog alone", async () => {
  const v = await mount("D:\\q\\e.md", "# e\n");
  v.toggle.click();
  await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
  press({ key: "=", code: "Equal" });
  expect(preferences().mdSize).toBe(17);
  openDialog();
  expect(press({ key: "=", code: "Equal" }).defaultPrevented).toBe(false);
  expect(preferences().mdSize).toBe(17);
});

test("ctrl+f searches the read view without changing its text; escape takes it all away", async () => {
  const v = await mount("D:\\q\\f.md", "one two **on**e\n");
  const before = v.article.textContent;
  expect(panelOf(v.el).hidden).toBe(true);
  expect(press({ key: "f" }).defaultPrevented).toBe(true);
  expect(panelOf(v.el).hidden).toBe(false);
  search(v.el, "one");
  expect(panelOf(v.el).querySelector(".va-find-count")!.textContent).toBe("1/2");
  expect(v.article.querySelectorAll("mark").length).toBe(3);
  expect(v.article.textContent).toBe(before);
  expect(press({ key: "Escape", ctrlKey: false }).defaultPrevented).toBe(true);
  expect(panelOf(v.el).hidden).toBe(true);
  expect(v.article.querySelector("mark")).toBeNull();
  expect(v.article.textContent).toBe(before);
});

test("the find keys stay out of an open dialog", async () => {
  const v = await mount("D:\\q\\g.md", "one\n");
  const dialog = openDialog();
  expect(press({ key: "f" }).defaultPrevented).toBe(false);
  expect(panelOf(v.el).hidden).toBe(true);
  dialog.remove();
  press({ key: "f" });
  openDialog();
  expect(press({ key: "Escape", ctrlKey: false }).defaultPrevented).toBe(false);
  expect(panelOf(v.el).hidden).toBe(false); // the dialog takes this escape
});

test("entering edit mode ends the search, and ctrl+f there stays with the editor", async () => {
  const v = await mount("D:\\q\\h.md", "one\n");
  press({ key: "f" });
  search(v.el, "one");
  expect(v.article.querySelector("mark")).not.toBeNull();
  v.toggle.click();
  await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
  expect(panelOf(v.el).hidden).toBe(true);
  expect(v.article.querySelector("mark")).toBeNull();
  expect(press({ key: "f" }).defaultPrevented).toBe(false);
  expect(panelOf(v.el).hidden).toBe(true);
  expect(v.editorHost.dataset.testEditor).toBe("one\n"); // nothing of the marks reached the text
});

test("a reload redraws the search on the new content, keeping the position", async () => {
  const path = "D:\\q\\i.md";
  const v = await mount(path, "one one one\n");
  press({ key: "f" });
  search(v.el, "one");
  panelOf(v.el).querySelector<HTMLInputElement>("input")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  expect(panelOf(v.el).querySelector(".va-find-count")!.textContent).toBe("2/3");
  rewrite(path, "one one one one\n");
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(panelOf(v.el).querySelector(".va-find-count")!.textContent).toBe("2/4"));
  expect(v.article.querySelectorAll("mark").length).toBe(4);
  expect(v.article.querySelectorAll(".md-find-current").length).toBe(1);
});

test("code blocks get a copy button, also after a reload, and diagrams do not", async () => {
  const path = "D:\\q\\c2.md";
  const v = await mount(path, "```js\nconst a = 1;\n```\n\n```mermaid\ngraph\n```\n");
  expect(v.article.querySelectorAll(".md-code-copy").length).toBe(1);
  v.article.querySelector<HTMLButtonElement>(".md-code-copy")!.click();
  expect(platform.copyText).toHaveBeenLastCalledWith("const a = 1;");
  rewrite(path, "```\nnew\n```\n");
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(v.article.textContent).toContain("new"));
  expect(v.article.querySelectorAll(".md-code-copy").length).toBe(1);
});

test("a reload keeps the old content on screen until the new one is finished", async () => {
  const path = "D:\\q\\j.md";
  const v = await mount(path, "# old\n");
  let release!: () => void;
  mermaidGate = new Promise<void>((r) => (release = r));
  rewrite(path, "# new\n");
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(mermaidRoots.at(-1)).not.toBe(v.article));
  expect(v.article.textContent).toContain("old");
  release();
  await vi.waitFor(() => expect(v.article.textContent).toContain("new"));
  expect(v.article.querySelector("#new")).not.toBeNull();
  expect(v.el.querySelector(".toc a")!.getAttribute("href")).toBe("#new");
});

test("a reload restores where the reader has scrolled to by then", async () => {
  const path = "D:\\q\\k.md";
  const v = await mount(path, "# old\n");
  v.el.scrollTop = 120;
  let release!: () => void;
  mermaidGate = new Promise<void>((r) => (release = r));
  rewrite(path, "# new\n");
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(mermaidRoots.at(-1)).not.toBe(v.article));
  v.el.scrollTop = 300;
  const scrollTo = vi.spyOn(v.el, "scrollTo");
  release();
  await vi.waitFor(() => expect(v.article.textContent).toContain("new"));
  expect(scrollTo).toHaveBeenLastCalledWith(0, 300);
});

test("a reload keeps the details the reader opened, so the page height stays", async () => {
  const path = "D:\\q\\l.md";
  const v = await mount(path, "<details><summary>a</summary>x</details>\n\n<details><summary>b</summary>y</details>\n");
  v.article.querySelectorAll("details")[1].open = true;
  rewrite(path, "<details><summary>a</summary>x2</details>\n\n<details><summary>b</summary>y2</details>\n");
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(v.article.textContent).toContain("y2"));
  expect([...v.article.querySelectorAll("details")].map((d) => d.open)).toEqual([false, true]);
});

test("a theme change during the preparation redraws the diagrams after the swap", async () => {
  const path = "D:\\q\\m.md";
  const v = await mount(path, "# old\n");
  let release!: () => void;
  mermaidGate = new Promise<void>((r) => (release = r));
  rewrite(path, "# new\n");
  window.dispatchEvent(new Event("focus"));
  await vi.waitFor(() => expect(mermaidRoots.at(-1)).not.toBe(v.article));
  themeChanged();
  mermaidGate = null;
  mermaidRoots.length = 0;
  release();
  await vi.waitFor(() => expect(v.article.textContent).toContain("new"));
  await vi.waitFor(() => expect(mermaidRoots).toContain(v.article));
});

test("an unchanged reload does not redraw the page", async () => {
  const path = "D:\\q\\n.md";
  const v = await mount(path, "# same\n");
  const heading = v.article.querySelector("h1");
  window.dispatchEvent(new Event("focus"));
  await settle();
  expect(v.article.querySelector("h1")).toBe(heading);
});

// The watch polls once a second: these run its rounds on a fake clock instead of waiting for them.
const withFakeClock = async (run: () => Promise<void>) => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try { await run(); } finally { vi.useRealTimers(); }
};
const rounds = (n: number) => vi.advanceTimersByTimeAsync(n * 1200);

test("a change on disk shows without the window being activated", () => withFakeClock(async () => {
  const path = "D:\\q\\o.md";
  const v = await mount(path, "# old\n");
  await rounds(1);
  rewrite(path, "# new\n");
  await rounds(1);
  await vi.waitFor(() => expect(v.article.textContent).toContain("new"));
}));

test("a selection holds the reload back until it is released", () => withFakeClock(async () => {
  const path = "D:\\q\\p.md";
  const v = await mount(path, "# old\n");
  await rounds(1);
  const selection = getSelection()!;
  selection.selectAllChildren(v.article);
  rewrite(path, "# new\n");
  await rounds(3);
  expect(v.article.textContent).toContain("old");
  selection.removeAllRanges();
  await rounds(1);
  await vi.waitFor(() => expect(v.article.textContent).toContain("new"));
}));

test("edit mode is left alone, and what changed meanwhile shows when it ends", () => withFakeClock(async () => {
  const path = "D:\\q\\t.md";
  const v = await mount(path, "# old\n");
  await rounds(1);
  v.toggle.click();
  await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
  rewrite(path, "# new\n");
  await rounds(3);
  expect(v.editorHost.dataset.testEditor).toBe("# old\n");
  expect(v.article.textContent).toContain("old");
  v.toggle.click();
  await vi.waitFor(() => expect(v.article.textContent).toContain("new"));
}));

test("a file that could not be read when it changed is tried again", () => withFakeClock(async () => {
  const path = "D:\\q\\r.md";
  const v = await mount(path, "# old\n");
  await rounds(1);
  rewrite(path, "# new\n");
  const locked = Promise.reject(new Error("locked"));
  locked.catch(() => {});
  gate = locked;
  await rounds(1);
  expect(v.article.textContent).toContain("old");
  await rounds(1);
  await vi.waitFor(() => expect(v.article.textContent).toContain("new"));
}));

test("a deleted file keeps what is on screen", () => withFakeClock(async () => {
  const path = "D:\\q\\u.md";
  const v = await mount(path, "# old\n");
  await rounds(1);
  disk.delete(path);
  await rounds(2);
  expect(v.article.textContent).toContain("old");
}));

test("the watch ends with the view", () => withFakeClock(async () => {
  const path = "D:\\q\\v.md";
  await mount(path, "# old\n");
  const stat = vi.spyOn(platform, "fileStat");
  document.body.replaceChildren();
  await rounds(3);
  expect(stat).not.toHaveBeenCalled();
  stat.mockRestore();
}));

test("focus looks at the stamp first and reads nothing when it is unchanged", () => withFakeClock(async () => {
  const path = "D:\\\\q\\\\s.md";
  await mount(path, "# same\n");
  await rounds(1); // the first round has seen the file
  reads.length = 0;
  window.dispatchEvent(new Event("focus"));
  await rounds(1);
  expect(reads).toEqual([]);
}));

test("a markdown file over 10 MiB is refused with a clear message", async () => {
  const path = "D:\\\\q\\\\big.md";
  disk.set(path, new Uint8Array(10 * 1024 * 1024 + 1));
  const { createViewer } = await import("../src/md/viewer");
  await expect(createViewer(async () => editorFixture).mount(document.createElement("div"), path)).rejects.toThrow("10 MiB");
  expect(reads).toEqual([]);
});

test("a file that grew past the limit keeps the screen", () => withFakeClock(async () => {
  const path = "D:\\\\q\\\\grow.md";
  const v = await mount(path, "# old\n");
  await rounds(1);
  disk.set(path, new Uint8Array(10 * 1024 * 1024 + 1));
  stamps.set(path, 9);
  reads.length = 0;
  await rounds(3);
  expect(v.article.textContent).toContain("old");
  expect(reads).toEqual([]);
}));

test("right-click on a link is left to the context menu; middle-click follows it without navigating the webview", async () => {
  const v = await mount("D:\\\\q\\\\l.md", "[x](https://example.com)\n");
  const a = v.article.querySelector("a")!;
  a.dispatchEvent(new MouseEvent("auxclick", { button: 2, bubbles: true, cancelable: true }));
  await settle();
  expect(platform.openExternal).not.toHaveBeenCalled();
  const middle = new MouseEvent("auxclick", { button: 1, bubbles: true, cancelable: true });
  a.dispatchEvent(middle);
  await settle();
  expect(middle.defaultPrevented).toBe(true);
  expect(platform.openExternal).toHaveBeenCalledTimes(1);
  expect(platform.openExternal).toHaveBeenCalledWith("https://example.com");
});

test("ctrl+e and ctrl+s stay out of an open dialog", async () => {
  const v = await mount("D:\\\\q\\\\d.md", "# a\n");
  const dialog = openDialog();
  press({ key: "e" });
  await settle();
  expect(v.toggle.textContent).toBe("편집");
  expect(v.editorHost.hidden).toBe(true);
  dialog.remove();
});

test("a whole-file rewrite asks with the safe default and shows the reason", async () => {
  const path = "D:\\\\q\\\\w.md";
  const v = await mount(path, "# a\n");
  v.toggle.click();
  await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
  v.editorHost.dataset.testEditor = "FORCE-REWRITE\n";
  press({ key: "s" });
  await settle();
  expect(platform.confirmDanger).toHaveBeenCalledWith(expect.stringContaining("사유: test reason"), "전체 다시 쓰기");
  expect(new TextDecoder().decode(disk.get(path))).toBe("# a\n");
});

test("ctrl+s in edit mode leaves an open dialog alone", async () => {
  const path = "D:\\q\\ds.md";
  const v = await mount(path, "# a\n");
  v.toggle.click();
  await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
  v.editorHost.dataset.testEditor = "# a\n\nmore\n";
  const dialog = openDialog();
  press({ key: "s" });
  await settle();
  expect(new TextDecoder().decode(disk.get(path))).toBe("# a\n");
  dialog.remove();
});

const sourceItem = (el: HTMLElement) =>
  [...el.querySelectorAll("button")].find((b) => b.querySelector(".va3d-menu-label")?.textContent === "원문 텍스트로 보기")!;

test("read mode switches to the source at once", async () => {
  const path = "D:\\q\\source.md";
  const v = await mount(path, "# one\n");
  sourceItem(v.el).click();
  await settle();
  expect(platform.confirmDiscard).not.toHaveBeenCalled();
  expect(openAs.mock.calls).toEqual([[path, true, undefined]]);
});

test("cancelling the switch keeps the editor", async () => {
  const v = await mount("D:\\q\\source.md", "# one\n");
  v.toggle.click();
  await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
  v.editorHost.dataset.testEditor = "# mine\n";
  vi.mocked(platform.confirmDiscard).mockResolvedValueOnce(false);
  sourceItem(v.el).click();
  await settle();
  expect(platform.confirmDiscard).toHaveBeenCalledTimes(1);
  expect(openAs).not.toHaveBeenCalled();
  expect(v.toggle.textContent).toBe("읽기");
  expect(v.editorHost.dataset.testEditor).toBe("# mine\n");
});

test("an approved switch is not blocked again", async () => {
  const path = "D:\\q\\source.md";
  const v = await mount(path, "# one\n");
  v.toggle.click();
  await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
  v.editorHost.dataset.testEditor = "# mine\n";
  const leaveBlocked = () => {
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    return leave.defaultPrevented;
  };
  expect(leaveBlocked()).toBe(true);
  vi.mocked(platform.confirmDiscard).mockResolvedValueOnce(true);
  let blocked: boolean | null = null;
  openAs.mockImplementationOnce(() => { blocked = leaveBlocked(); });
  sourceItem(v.el).click();
  await settle();
  expect(openAs.mock.calls).toEqual([[path, true, undefined]]);
  expect(blocked).toBe(false);
});

test("the switch waits for a running save", async () => {
  const path = "D:\\q\\source.md";
  const v = await mount(path, "# one\n");
  v.toggle.click();
  await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
  v.editorHost.dataset.testEditor = "# mine\n";
  let release!: () => void;
  const written = new Promise<void>((r) => (release = r));
  const write = vi.spyOn(platform, "writeFileChecked").mockImplementationOnce(async (p, _expected, bytes) => {
    await written;
    disk.set(p, bytes);
    return true;
  });
  press({ key: "s" });
  await vi.waitFor(() => expect(write).toHaveBeenCalled());
  sourceItem(v.el).click();
  await settle();
  expect(openAs).not.toHaveBeenCalled();
  release();
  await vi.waitFor(() => expect(openAs.mock.calls).toEqual([[path, true, undefined]]));
  expect(platform.confirmDiscard).not.toHaveBeenCalled();
  expect(new TextDecoder().decode(disk.get(path))).toContain("mine");
  write.mockRestore();
});

/** Gives the blocks a height of 100 px each (happy-dom has no layout). */
const stackBlocks = () => {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const scroller = document.body.firstElementChild!;
    if (this === scroller) return { top: 0, bottom: 0 } as DOMRect;
    const blocks = [...scroller.querySelectorAll("[data-line]")], at = blocks.indexOf(this);
    const top = (at < 0 ? 0 : at * 100) - scroller.scrollTop;
    return { top, bottom: (at < 0 ? blocks.length * 100 : at * 100 + 100) - scroller.scrollTop } as DOMRect;
  });
};
const restoreLayout = () => {
  vi.mocked(Element.prototype.getClientRects).mockRestore();
  vi.mocked(Element.prototype.getBoundingClientRect).mockRestore();
  history.replaceState(null, "", "/");
};

test("the switch hands over the source line at the top of the window", async () => {
  const path = "D:\\q\\source.md";
  const v = await mount(path, "one\n\ntwo\n\nthree\n\nfour\n");
  stackBlocks();
  try {
    v.el.scrollTop = 200;
    sourceItem(v.el).click();
    await settle();
    expect(openAs.mock.calls).toEqual([[path, true, 5]]);
  } finally { restoreLayout(); }
});

test("a start line in the address places the first render only", async () => {
  const path = "D:\\q\\source.md";
  history.replaceState(null, "", "/?line=5");
  stackBlocks();
  try {
    const v = await mount(path, "one\n\ntwo\n\nthree\n\nfour\n");
    expect(v.el.scrollTop).toBe(200);
    v.toggle.click();
    await vi.waitFor(() => expect(v.toggle.textContent).toBe("읽기"));
    v.el.scrollTop = 30;
    v.toggle.click();
    await vi.waitFor(() => expect(v.toggle.textContent).toBe("편집"));
    await settle();
    expect(v.el.scrollTop).toBe(30);
  } finally { restoreLayout(); }
});

test("a reader who scrolled while the diagrams were drawn is not pulled back", async () => {
  history.replaceState(null, "", "/?line=5");
  stackBlocks();
  let drawn!: () => void;
  mermaidGate = new Promise<void>((r) => (drawn = r));
  try {
    const mounting = mount("D:\\q\\source.md", "one\n\ntwo\n\nthree\n\nfour\n");
    await vi.waitFor(() => expect(mermaidRoots.length).toBe(1));
    const el = document.body.firstElementChild!;
    expect(el.scrollTop).toBe(200);
    el.scrollTop = 40;
    drawn();
    await mounting;
    expect(el.scrollTop).toBe(40);
  } finally { restoreLayout(); }
});

test("a cp949 file reads as Korean, read-only with the way to edit it, until it becomes utf-8", async () => {
  const path = "D:\\q\\cp.md";
  const v = await mount(path, "x");
  const banner = v.el.querySelector<HTMLElement>(".md-banner")!;
  expect(banner.hidden).toBe(true);
  disk.set(path, new Uint8Array([0x23, 0x20, 0xc7, 0xd1, 0xb1, 0xdb])); // "# 한글"
  stamps.set(path, 1);
  v.toggle.click(); // entering edit mode re-reads the file and then stays in read mode
  await vi.waitFor(() => expect(v.article.textContent).toContain("한글"));
  await settle();
  expect(v.toggle.disabled).toBe(true);
  expect(v.toggle.textContent).toBe("편집");
  expect(banner.hidden).toBe(false);
  expect(banner.textContent).toContain("원문 텍스트로 보기");
  expect(v.toggle.title).toBe(banner.textContent);
});

test("the switch works while the first diagrams are still being drawn", async () => {
  const path = "D:\\q\\source.md";
  let drawn!: () => void;
  mermaidGate = new Promise<void>((r) => (drawn = r));
  const alerted = vi.spyOn(platform, "alert");
  const mounting = mount(path, "one\n");
  await vi.waitFor(() => expect(mermaidRoots.length).toBe(1));
  sourceItem(document.body).click();
  await vi.waitFor(() => expect(openAs.mock.calls.length + alerted.mock.calls.length).toBe(1));
  expect(alerted).not.toHaveBeenCalled();
  expect(openAs.mock.calls).toEqual([[path, true, undefined]]);
  drawn();
  await mounting;
  alerted.mockRestore();
});
