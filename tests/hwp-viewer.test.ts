// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { FromWorker, PageSize, ToWorker } from "../src/office/hwp/protocol";
import { layoutPages, PADDING } from "../src/office/hwp/schedule";

const state = vi.hoisted(() => ({
  bytes: new Uint8Array(), size: -1, opened: [] as string[], alerts: [] as string[], copied: [] as string[], copyFails: false,
  /** The discard questions asked, and the answer they get. */
  discards: [] as [string, string | undefined][], discardAnswer: true,
  /** The real path of a path the window was opened with, when it differs. */
  canon: {} as Record<string, string>,
}));
vi.mock("../src/platform", () => ({ platform: {
  fileSize: async () => state.size >= 0 ? state.size : state.bytes.length,
  readFileRaw: async () => state.bytes.slice().buffer,
  canonicalPath: async (path: string) => state.canon[path] ?? path,
  openExternal: async (url: string) => { state.opened.push(url); },
  alert: async (message: string) => { state.alerts.push(message); },
  copyText: async (text: string) => { if (state.copyFails) throw new Error("클립보드를 열 수 없습니다"); state.copied.push(text); },
  onCloseRequested: async () => {},
  setWindowTitle: async () => {},
  confirmDiscard: async (text: string, label?: string) => { state.discards.push([text, label]); return state.discardAnswer; },
} }));
// The edit chunk fails to load, as it would when its file is missing: only the 편집 button imports it.
// A test that needs edit mode itself sets `editMode.available`.
const editMode = vi.hoisted(() => ({
  available: false,
  entered: 0,
  onExit: null as ((next: { format: string; path: string; name: string; bytes: Uint8Array }) => void) | null,
}));
vi.mock("../src/office/hwp/edit/edit-mode", () => {
  if (!editMode.available) throw new Error("the edit chunk is missing");
  return {
    enterEdit: async (_root: HTMLElement, o: { onExit: typeof editMode.onExit }) => {
      editMode.entered++; editMode.onExit = o.onExit;
      return { dirty: false };
    },
    studioErrorMessage: (e: unknown) => String(e),
  };
});
/** The studio's drafts (what the viewer reads and deletes) and the questions the viewer asks. */
const drafts = vi.hoisted(() => ({
  rows: {} as Record<string, unknown>,
  deleted: [] as string[],
  dialogs: [] as { message: string; buttons: { label: string; value: string }[]; defaultValue: string; cancelValue: string }[],
  /** The label of the button the next question gets; null for Esc. */
  answer: null as string | null,
}));
vi.mock("../src/office/hwp/edit/recovery", async importOriginal => {
  const real = await importOriginal<typeof import("../src/office/hwp/edit/recovery")>();
  return {
    ...real,
    // Watched, so a test can wait for the viewer's draft lookup to finish.
    findDraft: vi.fn(real.findDraft),
    idbDraftStore: () => ({
      get: async (id: string) => drafts.rows[id] ?? null,
      delete: async (id: string) => { drafts.deleted.push(id); delete drafts.rows[id]; },
    }),
  };
});
vi.mock("../src/ui/dialog", async importOriginal => ({
  ...await importOriginal<typeof import("../src/ui/dialog")>(),
  showDialog: async (o: (typeof drafts.dialogs)[number]) => {
    drafts.dialogs.push(o);
    return o.buttons.find(b => b.label === drafts.answer)?.value ?? o.cancelValue;
  },
}));
import { sha256Hex } from "../src/office/hwp/edit/hash";
import { findDraft, recordDraft } from "../src/office/hwp/edit/recovery";
import viewer, { COPIED_ALL, COPY_EMPTY, COPY_STOPPED, ENGINE_STOPPED, failureMessage, PAGE_FAILED, readView } from "../src/office/hwp/viewer";
import { HWP_DRAFT_DISCARD, HWP_EDIT, HWP_EDIT_FAILED, HWP_EDIT_LOAD_FAILED } from "../src/ui/strings";

const A4: PageSize = { width: 793.7, height: 1122.5 };
const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Stands in for the engine worker: answers `open` with `reply`, records everything else. */
class FakeWorker {
  static all: FakeWorker[] = [];
  static reply: FromWorker = { type: "opened", format: "hwp", pages: [A4] };
  static throws = false;
  /** While set, `open` waits for the test to send its answer. */
  static hold = false;
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  sent: ToWorker[] = [];
  terminated = false;
  constructor(readonly url: URL, readonly options: WorkerOptions) {
    if (FakeWorker.throws) throw new Error("blocked");
    FakeWorker.all.push(this);
  }
  postMessage(message: ToWorker) {
    this.sent.push(message);
    if (message.type === "open" && !FakeWorker.hold) queueMicrotask(() => this.send(FakeWorker.reply));
  }
  terminate() { this.terminated = true; }
  send(message: FromWorker) { this.onmessage?.({ data: message } as MessageEvent<FromWorker>); }
  crash(message: string) {
    const event = new ErrorEvent("error", { message, cancelable: true });
    this.onerror?.(event);
    return event.defaultPrevented;
  }
  /** Pages asked for, in order. */
  get renders() { return this.sent.flatMap(m => m.type === "render" ? [m.page] : []); }
}
const worker = () => FakeWorker.all[FakeWorker.all.length - 1];

// happy-dom has no layout: the scroll box is 900×600 unless a test says otherwise, and scroll
// offsets are stored as set.
const box = { width: 900, height: 600 };
const offsets = new WeakMap<Element, { top: number; left: number }>();
const offset = (el: Element) => { let o = offsets.get(el); if (!o) offsets.set(el, o = { top: 0, left: 0 }); return o; };
const scrollBox = (name: "clientWidth" | "clientHeight", value: () => number) =>
  Object.defineProperty(HTMLElement.prototype, name, { configurable: true, get(this: HTMLElement) { return this.classList.contains("hwp-scroll") ? value() : 0; } });
scrollBox("clientWidth", () => box.width);
scrollBox("clientHeight", () => box.height);
for (const name of ["scrollTop", "scrollLeft"] as const) {
  Object.defineProperty(HTMLElement.prototype, name, {
    configurable: true,
    get(this: HTMLElement) { return offset(this)[name === "scrollTop" ? "top" : "left"]; },
    set(this: HTMLElement, v: number) { offset(this)[name === "scrollTop" ? "top" : "left"] = v; },
  });
}
vi.stubGlobal("Worker", FakeWorker);

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));
const svg = (body = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="793.3" height="1122" viewBox="0 0 793.3 1122">${body}</svg>`;
/** A run with no character boundaries: one span each. */
const run = (text: string, y = 100) => ({ text, x: 50, y, w: 40, size: 12, charX: [0, 40], font: "", sep: "" as const });

async function open(pages: PageSize[] = Array(10).fill(A4), path = "a.hwp") {
  state.bytes = new Uint8Array(64); state.bytes.set(CFB);
  FakeWorker.reply = { type: "opened", format: "hwp", pages };
  const root = document.createElement("div"); document.body.append(root);
  await viewer.mount(root, path);
  const scroll = root.querySelector<HTMLElement>(".hwp-scroll")!;
  const page = (n: number) => root.querySelector<HTMLElement>(`.hwp-page[data-page="${n}"]`)!;
  const status = () => root.querySelector(".office-status-info")!.textContent;
  const scrollTo = async (top: number) => { scroll.scrollTop = top; scroll.dispatchEvent(new Event("scroll")); await frame(); };
  return { root, scroll, page, status, scrollTo, w: worker() };
}

beforeEach(() => {
  state.size = -1; state.opened = []; state.alerts = []; state.copied = []; state.copyFails = false;
  state.discards = []; state.discardAnswer = true; state.canon = {};
  FakeWorker.all = []; FakeWorker.throws = false; FakeWorker.hold = false;
  editMode.available = false; editMode.entered = 0; editMode.onExit = null;
  box.width = 900; box.height = 600;
  Object.assign(drafts, { rows: {}, deleted: [], dialogs: [], answer: null });
  localStorage.clear();
  document.body.replaceChildren();
});
afterEach(() => { document.getSelection()?.removeAllRanges(); });

test("files over 100 MiB and files that are not hwp are refused before the engine starts", async () => {
  state.size = 101 * 1024 * 1024;
  await expect(viewer.mount(document.createElement("div"), "big.hwp")).rejects.toThrow("한글 파일이 100 MiB를 초과합니다.");
  state.size = -1; state.bytes = new TextEncoder().encode("plain text, renamed");
  await expect(viewer.mount(document.createElement("div"), "fake.hwp")).rejects.toThrow("한글 파일이 손상되었거나 올바른 형식이 아닙니다.");
  expect(FakeWorker.all).toEqual([]);
});

test("every failure the worker reports has its own message, and the worker is let go", async () => {
  state.bytes = new Uint8Array(64); state.bytes.set(CFB);
  const cases: [FromWorker & { type: "failed" }, string][] = [
    [{ type: "failed", code: "password", detail: "비밀번호가 필요한 문서" }, "암호로 보호된 한글 문서는 열 수 없습니다."],
    [{ type: "failed", code: "drm", detail: "DRM_PROTECTED" }, "DRM으로 보호된 한글 문서는 열 수 없습니다."],
    [{ type: "failed", code: "corrupt", detail: "CFB 오류" }, "한글 파일이 손상되었거나 올바른 형식이 아닙니다."],
    [{ type: "failed", code: "unsupported", detail: "지원하지 않는 HWP3" }, "지원하지 않는 한글 문서 버전입니다."],
    [{ type: "failed", code: "engine", detail: "CompileError" }, "한글 문서 엔진(wasm)을 불러오지 못했습니다: CompileError"],
    [{ type: "failed", code: "read", detail: "unreachable" }, "한글 파일을 읽을 수 없습니다: unreachable"],
  ];
  for (const [reply, message] of cases) {
    FakeWorker.reply = reply;
    await expect(viewer.mount(document.createElement("div"), "a.hwp")).rejects.toThrow(message);
    expect(worker().terminated, reply.code).toBe(true);
  }
  FakeWorker.reply = { type: "opened", format: "hwp", pages: [] };
  await expect(viewer.mount(document.createElement("div"), "a.hwp")).rejects.toThrow(failureMessage("corrupt", ""));
  expect(worker().terminated).toBe(true);
});

test("a worker that cannot start or dies while opening is reported", async () => {
  state.bytes = new Uint8Array(64); state.bytes.set(CFB);
  FakeWorker.throws = true;
  await expect(viewer.mount(document.createElement("div"), "a.hwp")).rejects.toThrow("한글 문서 엔진(wasm)을 불러오지 못했습니다: blocked");
  FakeWorker.throws = false;
  FakeWorker.reply = { type: "page", page: 9, svg: "", text: [] }; // ignored: only `opened` or `failed` settle the open
  const mounting = viewer.mount(document.createElement("div"), "a.hwp");
  mounting.catch(() => {});
  await vi.waitFor(() => { expect(worker()?.sent).toHaveLength(1); });
  expect(worker().crash("RuntimeError: unreachable")).toBe(true);
  await expect(mounting).rejects.toThrow("한글 파일을 읽을 수 없습니다: RuntimeError: unreachable");
  expect(worker().terminated).toBe(true);
});

test("the document is handed to a module worker; each page gets a placeholder of its size", async () => {
  const LANDSCAPE = { width: 1122.5, height: 793.7 };
  const { root, page, status, w } = await open([A4, LANDSCAPE]);
  expect(w.url.pathname).toMatch(/engine\.worker\.ts$/);
  expect(w.options).toEqual({ type: "module" });
  expect(w.sent[0]).toMatchObject({ type: "open" });
  expect((w.sent[0] as { bytes: ArrayBuffer }).bytes.byteLength).toBe(64);
  expect(root.querySelector(".office-root")!.getAttribute("data-office")).toBe("hwp");
  expect(root.querySelectorAll(".hwp-page")).toHaveLength(2);
  expect([page(1).style.width, page(1).style.height]).toEqual(["1122.5px", "793.7px"]);
  expect(status()).toBe("2페이지 중 1페이지   읽기 전용");
  // The landscape page is the widest: 1122.5 + 48 does not fit 900, so the zoom fits it.
  expect(root.querySelector(".office-zoom")!.textContent).toBe(`${Math.round(900 / (1122.5 + PADDING * 2) * 100)}%`);
});

test("pages are asked for one at a time, nearest first, and put in as they come", async () => {
  const { page, w } = await open();
  expect(w.renders).toEqual([0]);
  w.send({ type: "page", page: 0, svg: svg('<rect width="10" height="10"/>'), text: [run("첫 줄")] });
  // The second page starts within a screen below the first.
  expect(w.renders).toEqual([0, 1]);
  expect(page(0).querySelector(":scope > svg rect")).not.toBeNull();
  expect(page(0).querySelector(".hwp-text > span")!.textContent).toBe("첫 줄");
  // Text layer first, drawing over it.
  expect([...page(0).children].map(c => c.localName)).toEqual(["div", "svg"]);
  w.send({ type: "page", page: 1, svg: svg(), text: [] });
  expect(w.renders).toEqual([0, 1]);
});

test("scrolling away drops far pages, a late answer for one is thrown away, failed pages are not asked again", async () => {
  const { page, status, scrollTo, w } = await open();
  const tops = layoutPages(Array(10).fill(A4));
  w.send({ type: "page", page: 0, svg: svg(), text: [] });
  w.send({ type: "page", page: 1, svg: svg(), text: [] });
  await scrollTo(tops[5]);
  expect(status()).toBe("10페이지 중 6페이지   읽기 전용");
  expect(page(0).childElementCount + page(1).childElementCount).toBe(0);
  expect(w.renders.slice(2)).toEqual([5]);
  // Back at the top before page 5 arrives: nothing new is asked while it is out.
  await scrollTo(0);
  expect(w.renders.slice(2)).toEqual([5]);
  w.send({ type: "page", page: 7, svg: svg(), text: [] }); // never asked: ignored
  w.send({ type: "page", page: 5, svg: svg(), text: [] });
  expect(page(5).childElementCount).toBe(0);
  expect(w.renders.slice(2)).toEqual([5, 0]);
  w.send({ type: "failed", code: "render", detail: "panic", page: 0 });
  expect(page(0).textContent).toBe(PAGE_FAILED);
  expect(w.renders.slice(2)).toEqual([5, 0, 1]);
  w.send({ type: "page", page: 1, svg: "<html/>", text: [] }); // not an SVG document
  expect(page(1).textContent).toBe(PAGE_FAILED);
  // Rendered at first, asked again after being dropped, then failed: never asked a third time.
  await scrollTo(tops[5]);
  await scrollTo(0);
  expect(w.renders.filter(p => p < 2)).toEqual([0, 1, 0, 1]);
});

test("no more than six pages are kept, and the ones a selection reaches stay", async () => {
  box.height = 200; // a short window over small pages: 4 visible, 9 within a screen
  const small = Array(30).fill({ width: 300, height: 20 });
  const { page, scrollTo, w } = await open(small);
  const tops = layoutPages(small);
  /** Answers every request, including the ones each answer leads to. */
  let answered = 0;
  const settle = () => {
    while (answered < w.renders.length) {
      const p = w.renders[answered++];
      w.send({ type: "page", page: p, svg: svg(), text: [run(`쪽 ${p}`)] });
    }
  };
  settle();
  const live = () => [...document.querySelectorAll(".hwp-page")].filter(p => p.querySelector("svg")).map(p => Number((p as HTMLElement).dataset.page));
  expect(live()).toHaveLength(6);
  expect(live()).toContain(0);
  const range = document.createRange(); range.selectNodeContents(page(0).querySelector(".hwp-text > span")!);
  document.getSelection()!.addRange(range);
  await scrollTo(tops[15]);
  settle();
  expect(live()).toContain(0);
  expect(live().filter(p => p !== 0)).toHaveLength(6);
  document.getSelection()!.removeAllRanges();
  document.dispatchEvent(new Event("selectionchange"));
  await frame();
  expect(live()).not.toContain(0);
  expect(live().length).toBeLessThanOrEqual(6);
});

test("copy takes the text layer's runs with their separators", async () => {
  const { page, w } = await open();
  w.send({ type: "page", page: 0, svg: svg(), text: [run("첫 칸"), { ...run("둘째 칸"), sep: "\t" }, { ...run("셋째 칸", 120), sep: "\n" }] });
  const spans = page(0).querySelectorAll(".hwp-text > span");
  const range = document.createRange();
  range.setStart(spans[0].firstChild!, 2); range.setEnd(spans[2].firstChild!, 2);
  document.getSelection()!.addRange(range);
  const data = new DataTransfer();
  const event = new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true });
  page(0).dispatchEvent(event);
  expect(event.defaultPrevented).toBe(true);
  expect(data.getData("text/plain")).toBe("칸\t둘째 칸\n셋째");
});

test("a drag that starts on a page marks its text layer until the button comes up", async () => {
  const { page, w } = await open();
  w.send({ type: "page", page: 0, svg: svg(), text: [run("첫 칸")] });
  const layer = page(0).querySelector(".hwp-text")!;
  expect(layer.lastElementChild!.className).toBe("hwp-text-end");
  layer.querySelector("span")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  expect(layer.classList.contains("selecting")).toBe(true);
  document.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
  expect(layer.classList.contains("selecting")).toBe(false);
  layer.querySelector("span")!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  window.dispatchEvent(new Event("blur"));
  expect(layer.classList.contains("selecting")).toBe(false);
});

/** Ctrl+A as the window gets it, from `target` (bubbling) or the window itself. */
const selectAll = (target: EventTarget = window) => {
  const event = new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event.defaultPrevented;
};
const copy = (target: EventTarget = document) => {
  const data = new DataTransfer();
  const event = new ClipboardEvent("copy", { clipboardData: data, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return { prevented: event.defaultPrevented, data };
};
const toastText = () => { const t = document.querySelector<HTMLElement>(".va-toast"); return t && !t.hidden ? t.textContent : null; };

test("Ctrl+A selects the pages only; a text box and an open dialog keep it", async () => {
  const { root, page, w } = await open();
  w.send({ type: "page", page: 0, svg: svg(), text: [run("첫 줄")] });
  const pages = root.querySelector(".hwp-pages")!;
  const selection = document.getSelection()!;
  expect(selectAll()).toBe(true);
  const range = selection.getRangeAt(0);
  expect([range.startContainer, range.startOffset, range.endContainer, range.endOffset]).toEqual([pages, 0, pages, 10]);
  expect(range.intersectsNode(root.querySelector(".office-statusbar")!)).toBe(false);
  expect(range.intersectsNode(page(0).querySelector(".hwp-text > span")!)).toBe(true);
  // From the zoom slider too: it takes no text.
  selection.removeAllRanges();
  expect(selectAll(root.querySelector(".office-zoom-slider")!)).toBe(true);
  expect(selection.rangeCount).toBe(1);

  selection.removeAllRanges();
  const box = document.createElement("input"); document.body.append(box);
  expect(selectAll(box)).toBe(false);
  const dialog = document.createElement("dialog"); dialog.setAttribute("open", ""); document.body.append(dialog);
  expect(selectAll()).toBe(false);
  expect(selection.rangeCount).toBe(0);
});

test("the whole document keeps no page: scrolling it still holds six", async () => {
  box.height = 200;
  const small = Array(30).fill({ width: 300, height: 20 });
  const { scrollTo, w } = await open(small);
  const tops = layoutPages(small);
  let answered = 0;
  const settle = () => {
    while (answered < w.renders.length) {
      const p = w.renders[answered++];
      w.send({ type: "page", page: p, svg: svg(), text: [run(`쪽 ${p}`)] });
    }
  };
  settle();
  const live = () => document.querySelectorAll(".hwp-page > svg").length;
  selectAll();
  for (const p of [5, 10, 15, 20, 25, 29]) { await scrollTo(tops[p]); settle(); }
  expect(live()).toBeLessThanOrEqual(6);
  expect(w.renders.length).toBeGreaterThan(20);
});

test("copying the whole document asks the engine for every page's text and puts it on the clipboard", async () => {
  const { page, w } = await open();
  w.send({ type: "page", page: 0, svg: svg(), text: [run("첫 줄")] });
  expect(w.renders).toEqual([0, 1]); // page 1 is being drawn
  selectAll();
  const first = copy(page(0));
  expect(first.prevented).toBe(true);
  expect(first.data.getData("text/plain")).toBe("");
  copy(); // asked once while it is waiting
  expect(w.sent.filter(m => m.type === "text")).toHaveLength(1);
  // Page 1 comes in meanwhile and is put in as ever.
  w.send({ type: "page", page: 1, svg: svg(), text: [run("둘째 줄")] });
  expect(page(1).querySelector("svg")).not.toBeNull();
  w.send({ type: "text", text: "첫 줄\n둘째 줄\n…" });
  await vi.waitFor(() => expect(state.copied).toEqual(["첫 줄\n둘째 줄\n…"]));
  await vi.waitFor(() => expect(toastText()).toBe(COPIED_ALL));
  // A late or second answer copies nothing more.
  w.send({ type: "text", text: "다시" });
  await Promise.resolve();
  expect(state.copied).toHaveLength(1);
  // A selection inside the pages copies itself, as before.
  const range = document.createRange(); range.selectNodeContents(page(1).querySelector(".hwp-text > span")!);
  document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(range);
  expect(copy().data.getData("text/plain")).toBe("둘째 줄");
  expect(w.sent.filter(m => m.type === "text")).toHaveLength(1);
  expect(state.alerts).toEqual([]);
});

test("a copy of the whole document that cannot be made says why", async () => {
  const { w } = await open();
  const ask = () => { selectAll(); copy(); };
  ask();
  w.send({ type: "text-failed", detail: "page 3: panic" });
  ask();
  w.send({ type: "text", text: "" });
  state.copyFails = true;
  ask();
  w.send({ type: "text", text: "글" });
  await vi.waitFor(() => expect(state.alerts).toHaveLength(3));
  expect(state.alerts).toEqual(["문서 텍스트를 복사하지 못했습니다: page 3: panic", COPY_EMPTY, "클립보드를 열 수 없습니다"]);
  expect(state.copied).toEqual([]);
  // The engine stops while a copy waits, and a copy after that.
  ask();
  w.send({ type: "failed", code: "engine", detail: "gone" });
  ask();
  await vi.waitFor(() => expect(state.alerts.slice(3)).toEqual([COPY_STOPPED, COPY_STOPPED]));
  expect(w.sent.filter(m => m.type === "text")).toHaveLength(4);
});

test("a triple click selects the paragraph under the pointer", async () => {
  const { page, w } = await open();
  w.send({ type: "page", page: 0, svg: svg(), text: [
    { ...run("첫 줄"), charX: [0, 10, 20, 30] }, { ...run("이어진 글"), charX: [0, 10, 20, 30, 40, 50] },
    { ...run("다음 문단", 120), charX: [0, 10, 20, 30, 40, 50], sep: "\n" },
  ] });
  const spans = page(0).querySelectorAll(".hwp-text > span");
  const press = (detail: number) => {
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0, detail });
    spans[4].dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(press(2)).toBe(false); // a double click is the browser's word
  expect(press(3)).toBe(true);
  expect(copy().data.getData("text/plain")).toBe("첫 줄이어진 글");
});

test("only web and mail links open, outside the app", async () => {
  const { page, w } = await open();
  w.send({ type: "page", page: 0, svg: svg(
    '<a href="https://example.com/a%20b"><rect id="web" width="5" height="5"/></a>'
    + '<a href="javascript:alert(1)"><rect id="js" width="5" height="5"/></a>'
    + '<a href="mailto:x@example.com"><rect id="mail" width="5" height="5"/></a>'), text: [] });
  const click = (id: string) => {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    page(0).querySelector(`#hwp-p0-${id}`)!.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(click("web")).toBe(true);
  expect(click("js")).toBe(false); // the sanitizer took its href: not a link any more
  expect(click("mail")).toBe(true);
  await vi.waitFor(() => expect(state.opened).toEqual(["https://example.com/a%20b", "mailto:x@example.com"]));
});

test("zoom scales the pages and keeps the reading position; fit follows the window", async () => {
  const { root, scroll } = await open();
  const pages = root.querySelector<HTMLElement>(".hwp-pages")!;
  const percent = () => root.querySelector(".office-zoom")!.textContent;
  expect(percent()).toBe("100%"); // 793.7 + 48 fits 900: never above 100%
  scroll.scrollTop = 1000;
  root.querySelector<HTMLInputElement>(".office-zoom-slider")!.value = "100";
  root.querySelector<HTMLInputElement>(".office-zoom-slider")!.dispatchEvent(new Event("input"));
  expect(percent()).toBe("400%");
  expect(pages.style.zoom).toBe("4");
  // The point a third down the window stays there: (1000 + 200) × 4 − 200.
  expect(scroll.scrollTop).toBe(4600);
  // The horizontal centre of the pages stays in the middle: (793.7 + 48) / 2 × 4 − 450.
  expect(scroll.scrollLeft).toBeCloseTo(((793.7 + PADDING * 2) / 2) * 4 - 450, 6);
  // At 400% the window shows a quarter of the height in page units.
  expect(root.querySelector(".office-status-info")!.textContent).toBe("10페이지 중 2페이지   읽기 전용");
  box.width = 420;
  window.dispatchEvent(new Event("resize")); await frame();
  expect(percent()).toBe("400%"); // set by hand: the window does not change it
  root.querySelector<HTMLElement>('[aria-label="창에 맞춤"]')!.click();
  expect(percent()).toBe(`${Math.round(420 / (793.7 + PADDING * 2) * 100)}%`);
  box.width = 2000;
  window.dispatchEvent(new Event("resize")); await frame();
  expect(percent()).toBe("100%");
});

test("the top stays the top when zooming", async () => {
  const { root, scroll } = await open();
  root.querySelector<HTMLElement>('[aria-label="확대"]')!.click();
  expect(root.querySelector(".office-zoom")!.textContent).toBe("125%");
  expect(scroll.scrollTop).toBe(0);
});

test("Ctrl+wheel keeps the point under the pointer where it is, at the top as well", async () => {
  const { root, scroll } = await open();
  const pages = root.querySelector<HTMLElement>(".hwp-pages")!;
  // The scroll box starts 40px down and 10px across the window.
  vi.spyOn(scroll, "getBoundingClientRect").mockReturnValue({ top: 40, left: 10, right: 910, bottom: 640, width: 900, height: 600, x: 10, y: 40 } as DOMRect);
  const scale = () => Number(pages.style.zoom);
  const inset = (s: number) => Math.max(0, (900 - (793.7 + PADDING * 2) * s) / 2);
  /** The point under the pointer, in 100% units. */
  const under = (x: number, y: number) => [(scroll.scrollLeft + x - 10 - inset(scale())) / scale(), (scroll.scrollTop + y - 40) / scale()];
  // happy-dom's WheelEvent leaves out the modifier and the position.
  const wheel = (clientX: number, clientY: number, deltaY: number) => {
    const event = new WheelEvent("wheel", { deltaY, bubbles: true, cancelable: true });
    for (const [key, value] of Object.entries({ ctrlKey: true, clientX, clientY })) Object.defineProperty(event, key, { value });
    scroll.dispatchEvent(event);
  };

  scroll.scrollTop = 1000;
  const before = under(310, 190);
  wheel(310, 190, -100);
  expect(scale()).toBeCloseTo(Math.exp(0.2), 6);
  const after = under(310, 190);
  expect(after[0]).toBeCloseTo(before[0], 6);
  expect(after[1]).toBeCloseTo(before[1], 6);

  // At the top the page moves up too, so what is under the pointer stays.
  scroll.scrollTop = 0; scroll.scrollLeft = 0;
  const top = under(500, 340);
  wheel(500, 340, -100);
  expect(scroll.scrollTop).toBeGreaterThan(0);
  expect(under(500, 340)[1]).toBeCloseTo(top[1], 6);
});

test("an engine that stops leaves a banner and asks nothing more", async () => {
  const { root, scrollTo, w } = await open();
  const banner = root.querySelector<HTMLElement>(".va-banner")!;
  expect(banner.hidden).toBe(true);
  w.send({ type: "failed", code: "engine", detail: "gone" });
  expect(banner.hidden).toBe(false);
  expect(banner.textContent).toBe(ENGINE_STOPPED);
  expect(w.terminated).toBe(true);
  const asked = w.renders.length;
  await scrollTo(5000);
  expect(w.renders).toHaveLength(asked);
  expect(root.querySelector(".office-status-info")!.textContent).toMatch(/^10페이지 중 \d+페이지/);

  const second = await open();
  expect(second.w.crash("RangeError: Maximum call stack size exceeded")).toBe(true);
  expect(second.root.querySelector<HTMLElement>(".va-banner")!.hidden).toBe(false);
  expect(second.w.terminated).toBe(true);
});

test("an edit chunk that cannot be loaded is reported in Korean and the read view comes back", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const { root, w } = await open([A4, A4]);
  const edit = [...root.querySelectorAll("button")].find(b => b.textContent === HWP_EDIT)!;
  edit.click();
  await vi.waitFor(() => expect(root.querySelector(".hwp-pages")).not.toBeNull());
  expect(state.alerts).toHaveLength(1);
  // The module never loaded: a Korean sentence, with the English import error left to the console.
  expect(state.alerts[0]).toBe(`${HWP_EDIT_FAILED} ${HWP_EDIT_LOAD_FAILED}`);
  expect(state.alerts[0]).not.toMatch(/[A-Za-z]/);
  expect(logged).toHaveBeenCalledWith(expect.anything());
  logged.mockRestore();
  expect(w.terminated).toBe(true);
  expect(FakeWorker.all).toHaveLength(2);
  expect(worker().terminated).toBe(false);
  const reopened = worker().sent.find(m => m.type === "open");
  expect(reopened?.type === "open" && new Uint8Array(reopened.bytes)).toEqual(state.bytes);
  expect(root.querySelectorAll(".hwp-scroll")).toHaveLength(1);
  expect(root.querySelector("header")!.hidden).toBe(false);
  expect(root.querySelector(".hwp-edit")).toBeNull();
});

const DRAFT_FOUND = "저장하지 않은 편집 내용이 있습니다";
/** A draft of "a.hwp" (the bytes `open` reads) left by a window that is gone: it beats no more. */
async function leaveDraft(path = "a.hwp") {
  const bytes = new Uint8Array(64); bytes.set(CFB);
  recordDraft(localStorage, { draftId: "d1", path, sha256: await sha256Hex(bytes), format: "hwp", time: Date.now() - 60_000 });
  drafts.rows.d1 = { id: "d1", fileName: "a.hwp", sourceFormat: "hwp", savedAt: Date.now() - 30_000, byteLength: 2, data: new Uint8Array([9, 9]).buffer };
}
const draftBannerIn = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('.va-banner[data-kind="warning"]')].find(b => b.textContent?.includes(DRAFT_FOUND)) ?? null;
const editButton = (root: HTMLElement) => [...root.querySelectorAll("button")].find(b => b.textContent === HWP_EDIT)!;

test("a draft a window left behind is offered over the read view, and 버리기 deletes it once confirmed", async () => {
  await leaveDraft();
  const { root } = await open();
  await vi.waitFor(() => expect(draftBannerIn(root)).not.toBeNull());
  const banner = draftBannerIn(root)!;
  expect(banner.hidden).toBe(false);
  const buttons = [...banner.querySelectorAll("button")];
  expect(buttons.map(b => b.textContent)).toEqual(["복구", "버리기"]);
  // 취소 (or Esc): the draft, its entry and the banner stay.
  state.discardAnswer = false;
  buttons[1].click();
  await vi.waitFor(() => expect(state.discards).toEqual([[HWP_DRAFT_DISCARD, undefined]]));
  await new Promise(r => setTimeout(r, 20));
  expect(drafts.deleted).toEqual([]);
  expect(drafts.rows.d1).toBeDefined();
  expect(localStorage.getItem("va.hwp.drafts.v1:d1")).not.toBeNull();
  expect(banner.isConnected).toBe(true);
  // 버리기: asked again, then deleted.
  state.discardAnswer = true;
  buttons[1].click();
  await vi.waitFor(() => expect(drafts.deleted).toEqual(["d1"]));
  expect(state.discards).toHaveLength(2);
  expect(banner.isConnected).toBe(false);
  expect(localStorage.getItem("va.hwp.drafts.v1:d1")).toBeNull();
  // Without a draft, 편집 asks nothing.
  editButton(root).click();
  await vi.waitFor(() => expect(state.alerts).toHaveLength(1));
  expect(drafts.dialogs).toEqual([]);
});

test("a draft another window is still editing has no banner, and 편집 asks nothing", async () => {
  await leaveDraft();
  localStorage.setItem("va.hwp.beat.v1:d1", String(Date.now()));
  const lookup = vi.mocked(findDraft);
  lookup.mockClear();
  const { root } = await open();
  // The viewer has looked for a draft and found none it may offer: the other window still beats.
  await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1));
  expect(await lookup.mock.results[0].value).toBeNull();
  expect(draftBannerIn(root)).toBeNull();
  editButton(root).click();
  await vi.waitFor(() => expect(state.alerts).toHaveLength(1));
  expect(drafts.dialogs).toEqual([]);
});

test("the read view finds a draft recorded under the real path of a file opened in another case", async () => {
  state.canon["c:\\DOCS\\A.hwp"] = "C:\\docs\\a.hwp";
  await leaveDraft("C:\\docs\\a.hwp");
  const { root } = await open(undefined, "c:\\DOCS\\A.hwp");
  await vi.waitFor(() => expect(draftBannerIn(root)).not.toBeNull());
});

test("the read view does not offer a draft another window holds a lock on", async () => {
  await leaveDraft();
  const locks = {
    request: async () => undefined,
    query: async () => ({ held: [{ name: "va.hwp.edit.v1:d1" }], pending: [] }),
  };
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
  try {
    const lookup = vi.mocked(findDraft);
    lookup.mockClear();
    const { root } = await open();
    await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1));
    expect(await lookup.mock.results[0].value).toBeNull();
    expect(draftBannerIn(root)).toBeNull();
  } finally {
    Reflect.deleteProperty(navigator, "locks");
  }
});

test("편집 with a draft asks 복구, 버리고 편집 or 취소 first; 취소 is the safe answer", async () => {
  await leaveDraft();
  const { root } = await open();
  await vi.waitFor(() => expect(draftBannerIn(root)).not.toBeNull());
  editButton(root).click();
  await vi.waitFor(() => expect(drafts.dialogs).toHaveLength(1));
  const question = drafts.dialogs[0];
  expect(question.message).toContain(DRAFT_FOUND);
  expect(question.buttons.map(b => b.label)).toEqual(["복구", "버리고 편집", "취소"]);
  expect(question.defaultValue).toBe(question.buttons[2].value);
  expect(question.cancelValue).toBe(question.buttons[2].value);
  await new Promise(r => setTimeout(r, 20));
  // 취소: still reading, the draft kept.
  expect(root.querySelector(".hwp-scroll")).not.toBeNull();
  expect(state.alerts).toEqual([]);
  expect(drafts.deleted).toEqual([]);
  expect(draftBannerIn(root)).not.toBeNull();

  // 복구 that cannot start edit mode keeps the draft and its banner.
  drafts.answer = "복구";
  editButton(root).click();
  await vi.waitFor(() => expect(state.alerts).toHaveLength(1));
  await vi.waitFor(() => expect(root.querySelector(".hwp-scroll")).not.toBeNull());
  expect(state.alerts[0].startsWith(`${HWP_EDIT_FAILED} `)).toBe(true);
  expect(drafts.deleted).toEqual([]);
  expect(draftBannerIn(root)).not.toBeNull();

  // 버리고 편집 deletes the draft before it goes to edit mode.
  drafts.answer = "버리고 편집";
  editButton(root).click();
  await vi.waitFor(() => expect(state.alerts).toHaveLength(2));
  await vi.waitFor(() => expect(root.querySelector(".hwp-scroll")).not.toBeNull());
  expect(drafts.deleted).toEqual(["d1"]);
  expect(localStorage.getItem("va.hwp.drafts.v1:d1")).toBeNull();
  expect(draftBannerIn(root)).toBeNull();
  expect(drafts.dialogs).toHaveLength(3);
});

/** Edit mode is entered and left again; the read view's reopen waits on the engine until the test answers. */
async function leaveEditWhileReopening() {
  editMode.available = true;
  const { root } = await open();
  editButton(root).click();
  await vi.waitFor(() => expect(editMode.entered).toBe(1));
  FakeWorker.hold = true;
  const before = FakeWorker.all.length;
  editMode.onExit!({ format: "hwp", path: "a.hwp", name: "a.hwp", bytes: new Uint8Array(state.bytes) });
  await vi.waitFor(() => expect(FakeWorker.all).toHaveLength(before + 1));
  return { root, reopening: worker() };
}
const settle = () => new Promise(r => setTimeout(r, 20));

test("the latest return still shows the read view", async () => {
  const { root, reopening } = await leaveEditWhileReopening();
  FakeWorker.hold = false;
  reopening.send({ type: "opened", format: "hwp", pages: [A4] });
  await vi.waitFor(() => expect(root.querySelector(".office-body")).not.toBeNull());
  expect(root.querySelector(".office-statusbar")).not.toBeNull();
  expect(reopening.terminated).toBe(false);
});

test("edit during the return to the read view keeps the read view out", async () => {
  const { root, reopening } = await leaveEditWhileReopening();
  editButton(root).click();
  await vi.waitFor(() => expect(editMode.entered).toBe(2));
  reopening.send({ type: "opened", format: "hwp", pages: [A4] });
  await vi.waitFor(() => expect(reopening.terminated).toBe(true));
  await settle();
  expect(root.querySelector(".office-body")).toBeNull();
  expect(root.querySelector(".office-statusbar")).toBeNull();
  expect(editMode.entered).toBe(2);
});

test("a failed overtaken return is not alerted", async () => {
  const { root, reopening } = await leaveEditWhileReopening();
  editButton(root).click();
  await vi.waitFor(() => expect(editMode.entered).toBe(2));
  reopening.send({ type: "failed", code: "corrupt", detail: "" });
  await settle();
  expect(state.alerts).toEqual([]);
  expect(root.querySelector(".office-body")).toBeNull();
});

test("closing the window ends the worker", async () => {
  const { w } = await open();
  window.dispatchEvent(new Event("unload"));
  expect(w.terminated).toBe(true);
});

test("a disposed read view lets go of the window's keys, its worker and the frames it asked for", () => {
  const root = document.createElement("div"); document.body.append(root);
  const w = new FakeWorker(new URL("https://app.example/engine.worker.ts"), { type: "module" });
  let next = 1000;
  const request = vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation(() => ++next);
  const cancel = vi.spyOn(globalThis, "cancelAnimationFrame").mockImplementation(() => {});
  try {
    const view = readView(root, new ArrayBuffer(8), [A4, A4], w as unknown as Worker);
    const scroll = root.querySelector<HTMLElement>(".hwp-scroll")!;
    const pages = root.querySelector<HTMLElement>(".hwp-pages")!;
    scroll.dispatchEvent(new Event("scroll"));
    const scrolled = next;
    window.dispatchEvent(new Event("resize"));
    const resized = next; // the window's listeners run in order and this view's is the last one
    view.dispose();
    expect(w.terminated).toBe(true);
    const cancelled = cancel.mock.calls.map(([id]) => id);
    expect(cancelled).toContain(scrolled);
    expect(cancelled).toContain(resized);

    const asked = request.mock.calls.length;
    scroll.dispatchEvent(new Event("scroll"));
    expect(request.mock.calls).toHaveLength(asked);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selectAll();
    expect(selection.rangeCount && selection.getRangeAt(0).intersectsNode(pages)).toBeFalsy();
  } finally {
    request.mockRestore();
    cancel.mockRestore();
  }
});
