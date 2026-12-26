// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { applyPreferences, DEFAULTS } from "../src/settings/preferences";
let disk = new Uint8Array(), close: () => Promise<boolean>;
const { platform } = vi.hoisted(() => ({ platform: {
  fileSize: vi.fn(async () => disk.length), readFileRaw: vi.fn(async () => disk.slice().buffer),
  writeFileChecked: vi.fn(async (_path: string, _expected: Uint8Array, bytes: Uint8Array) => { disk = bytes.slice(); return true; }),
  setWindowTitle: vi.fn(async () => {}), confirmDiscard: vi.fn(async () => false), notice: vi.fn(async () => {}),
  onCloseRequested: vi.fn(async (fn: () => Promise<boolean>) => { close = fn; }),
  decodeCp949: vi.fn(async (bytes: Uint8Array) => {
    if (bytes.every(b => b < 128)) return new TextDecoder().decode(bytes);
    const text = new TextDecoder("euc-kr", { fatal: true }).decode(bytes); return text;
  }),
  encodeCp949: vi.fn(async (text: string) => new Uint8Array([...text].flatMap(c => c === "한" ? [0xc7, 0xd1] : [c.charCodeAt(0)]))),
  saveDialog: vi.fn(async () => "copy.txt"), writeFileNew: vi.fn(async () => {}),
} }));
vi.mock("../src/platform", () => ({ platform }));
vi.mock("../src/update/guard", () => ({ registerUpdateGuard: vi.fn() }));
const { openAs } = vi.hoisted(() => ({ openAs: vi.fn() }));
const { scrollToLine, topLine } = vi.hoisted(() => ({ scrollToLine: vi.fn(async () => true), topLine: vi.fn(async () => 1) }));
vi.mock("../src/text/selection", async (importOriginal) => ({ ...await importOriginal<typeof import("../src/text/selection")>(), scrollToLine, topLine }));
vi.mock("../src/view-mode", async (importOriginal) => ({ ...await importOriginal<typeof import("../src/view-mode")>(), openAs }));
import viewer from "../src/text/viewer";
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); };
const button = (text: string) => [...document.querySelectorAll("button")].find(b => (b.querySelector(".va3d-menu-label")?.textContent ?? b.textContent) === text)!;
const source = () => document.querySelector("textarea")!;
const edit = (text: string) => { source().value = text; source().dispatchEvent(new Event("input")); };
const status = () => document.querySelector('.text-root > p[role="status"]')!.textContent;
beforeEach(async () => {
  vi.clearAllMocks(); vi.spyOn(window,"addEventListener"); applyPreferences(DEFAULTS,false); disk = new TextEncoder().encode("한글\r\nline\r\n");
  document.body.replaceChildren();
  await viewer.mount(document.body, "test.txt");
});
afterEach(()=>{
  for(const [type,listener,options] of vi.mocked(window.addEventListener).mock.calls)window.removeEventListener(type,listener,options);
  vi.restoreAllMocks();
});
test("display options preserve source bytes, selection, read mode and unsaved edits",async()=>{
  const original=disk.slice(),text=source().value;expect(source().wrap).toBe("soft");
  source().setSelectionRange(1,3);applyPreferences({textFont:"serif",textSize:22,textWrap:false},false);
  expect(source().wrap).toBe("off");expect(source().readOnly).toBe(true);expect(source().value).toBe(text);expect(source().selectionStart).toBe(1);
  expect(disk).toEqual(original);expect(platform.writeFileChecked).not.toHaveBeenCalled();expect(await close()).toBe(true);
  button("편집").click();await settle();edit("mine\n");applyPreferences({textWrap:true,textSize:16},false);
  expect(source().wrap).toBe("soft");expect(source().value).toBe("mine\n");expect(await close()).toBe(false);
  button("저장").click();await settle();expect(new TextDecoder().decode(disk)).toBe("mine\r\n");
});
test("each discard prompt names what happens: close, reload", async () => {
  button("편집").click(); await settle(); edit("changed\n");
  expect(await close()).toBe(false);
  expect(platform.confirmDiscard).toHaveBeenLastCalledWith("저장하지 않은 변경 내용을 버리고 닫을까요?", "닫기");
  button("다시 읽기").click(); await settle();
  expect(platform.confirmDiscard).toHaveBeenLastCalledWith("저장하지 않은 변경 내용을 버리고 파일을 다시 읽을까요?", "다시 읽기");
  expect(source().value).toBe("changed\n");
});
test("read mode is immutable and cancelling a dirty close keeps edits", async () => {
  expect(source().readOnly).toBe(true);
  expect(document.querySelector("select")).toBeNull();
  expect(document.querySelector<HTMLElement>(".va-find")!.hidden).toBe(true);
  expect(status()).toBe("");
  button("편집").click(); await settle(); edit("changed\n");
  expect(await close()).toBe(false); expect(source().value).toBe("changed\n");
});
test("safe save preserves CRLF and clears dirty state", async () => {
  button("편집").click(); await settle(); edit("changed\n");
  button("저장").click(); await settle();
  expect(new TextDecoder().decode(disk)).toBe("changed\r\n");
  expect(await close()).toBe(true); expect(status()).toBe(""); expect(document.querySelector(".va-toast:not([hidden])")?.textContent).toBe("저장했습니다");
});
test("external write is not replaced and recovery copy retains edits", async () => {
  button("편집").click(); await settle(); edit("mine\n"); disk = new TextEncoder().encode("external");
  button("저장").click(); await settle();
  expect(platform.writeFileChecked).not.toHaveBeenCalled();
  expect(platform.notice).toHaveBeenCalledWith(expect.stringContaining("외부에서 바뀌었거나"), "warning"); expect(source().value).toBe("mine\n");
  button("다른 이름으로 저장…").click(); await settle();
  expect(platform.writeFileNew).toHaveBeenCalledWith("copy.txt", new TextEncoder().encode("mine\r\n"));
  expect(await close()).toBe(false);
});
test("write errors retain editor contents and permit retry", async () => {
  button("편집").click(); await settle(); edit("mine\n");
  platform.writeFileChecked.mockRejectedValueOnce(Error("disk full"));
  button("저장").click(); await settle(); expect(status()).toContain("disk full");
  expect(source().readOnly).toBe(false); expect(await close()).toBe(false);
  button("저장").click(); await settle(); expect(await close()).toBe(true);
});
test("mixed line endings and binary content are protected", async () => {
  disk = new TextEncoder().encode("a\r\nb\nc"); await viewer.mount(document.body, "mixed.txt");
  expect(button("편집").disabled).toBe(true); expect(status()).toContain("혼합");
  disk = new Uint8Array([0x41, 0]); await viewer.mount(document.body, "binary");
  expect(button("편집").disabled).toBe(true); expect(source().value).toBe("");
});
test("undecodable bytes point to the encoding setting, binary bytes do not", async () => {
  disk = new Uint8Array([0xc7, 0xd1]); document.body.replaceChildren(); await viewer.mount(document.body, "cp.txt");
  expect(status()).toContain("CP949");
  disk = new Uint8Array([0x41, 0, 0x42]); document.body.replaceChildren(); await viewer.mount(document.body, "bin.txt");
  expect(status()).toContain("바이너리"); expect(status()).not.toContain("CP949");
});
test("code files get a highlight layer that mirrors the source without changing it", async () => {
  disk = new TextEncoder().encode("def f():\n    return 1\n"); document.body.replaceChildren(); await viewer.mount(document.body, "code.py");
  const layer = document.querySelector<HTMLElement>(".text-highlight")!;
  await vi.waitFor(() => expect(layer.querySelector(".hljs-keyword")?.textContent).toBe("def"));
  expect(layer.textContent!.trimEnd()).toBe(source().value.trimEnd());
  expect(layer.getAttribute("aria-hidden")).toBe("true");
  expect(document.querySelector(".text-stack")!.getAttribute("data-highlight")).toBe("on");
  expect(disk).toEqual(new TextEncoder().encode("def f():\n    return 1\n"));
});
test("the highlight follows edits after a short pause and leaves plain text alone", async () => {
  disk = new TextEncoder().encode("x = 1\n"); document.body.replaceChildren(); await viewer.mount(document.body, "code.py");
  button("편집").click(); await settle();
  edit("import os\n");
  await vi.waitFor(() => expect(document.querySelector(".text-highlight")!.textContent).toContain("import os"));
  disk = new TextEncoder().encode("plain\n"); document.body.replaceChildren(); await viewer.mount(document.body, "notes.txt");
  expect(document.querySelector(".text-stack")!.getAttribute("data-highlight")).not.toBe("on");
});
test("turning highlighting off in settings drops the layer and keeps the text", async () => {
  disk = new TextEncoder().encode("def f(): pass\n"); document.body.replaceChildren(); await viewer.mount(document.body, "code.py");
  await vi.waitFor(() => expect(document.querySelector(".text-stack")!.getAttribute("data-highlight")).toBe("on"));
  applyPreferences({ textHighlight: false }, false);
  await vi.waitFor(() => expect(document.querySelector(".text-stack")!.getAttribute("data-highlight")).not.toBe("on"));
  expect(source().value).toBe("def f(): pass\n");
  applyPreferences({ textHighlight: true }, false);
  await vi.waitFor(() => expect(document.querySelector(".text-stack")!.getAttribute("data-highlight")).toBe("on"));
});
test("the layer scrolls and wraps with the source", async () => {
  disk = new TextEncoder().encode("x = 1\n".repeat(50)); document.body.replaceChildren(); await viewer.mount(document.body, "code.py");
  const stack = document.querySelector<HTMLElement>(".text-stack")!, layer = document.querySelector<HTMLElement>(".text-highlight")!;
  expect(stack.getAttribute("data-wrap")).toBe("soft");
  source().scrollTop = 40; source().scrollLeft = 7; source().dispatchEvent(new Event("scroll"));
  expect(layer.scrollTop).toBe(40); expect(layer.scrollLeft).toBe(7);
  applyPreferences({ textWrap: false }, false);
  expect(stack.getAttribute("data-wrap")).toBe("off");
});
test("typing keeps the mirrored box, so scrollbars and wrapping do not jump", async () => {
  disk = new TextEncoder().encode("x = 1\n"); document.body.replaceChildren(); await viewer.mount(document.body, "code.py");
  const stack = document.querySelector<HTMLElement>(".text-stack")!;
  await vi.waitFor(() => expect(stack.getAttribute("data-highlight")).toBe("on"));
  expect(stack.getAttribute("data-mirror")).toBe("on");
  button("편집").click(); await settle();
  edit("y = 2\n");
  expect(stack.getAttribute("data-highlight")).not.toBe("on");
  expect(stack.getAttribute("data-mirror")).toBe("on");
  document.body.replaceChildren(); disk = new TextEncoder().encode("plain\n"); await viewer.mount(document.body, "notes.txt");
  expect(document.querySelector(".text-stack")!.getAttribute("data-mirror")).not.toBe("on");
});
test("large edits stay plain while typing and get colours again after saving", async () => {
  disk = new TextEncoder().encode("x = 1\n"); document.body.replaceChildren(); await viewer.mount(document.body, "code.py");
  const stack = document.querySelector<HTMLElement>(".text-stack")!;
  button("편집").click(); await settle();
  edit(`s = "${"a".repeat(210_000)}"\n`); // over the live limit, few tokens (happy-dom parses spans slowly)
  await new Promise((r) => setTimeout(r, 400));
  expect(stack.getAttribute("data-highlight")).not.toBe("on");
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "s", ctrlKey: true }));
  await vi.waitFor(() => expect(stack.getAttribute("data-highlight")).toBe("on"), { timeout: 5000 });
});
test("the toolbar is the shared document bar: file menu first, 편집 on the right", () => {
  const bar = document.querySelector(".text-bar")!;
  expect(bar.firstElementChild!.classList.contains("va3d-menubar")).toBe(true);
  expect([...bar.querySelectorAll(".va-viewer-controls button")].map((b) => b.textContent)).toEqual(["편집"]);
});
test("Ctrl+F opens the shared find bar; results show in its count and Esc closes it", async () => {
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, cancelable: true }));
  const bar = document.querySelector<HTMLElement>(".va-find")!;
  expect(bar.hidden).toBe(false);
  const input = bar.querySelector<HTMLInputElement>("input[type=search]")!;
  expect(document.activeElement).toBe(input);
  input.value = "없는 말"; input.dispatchEvent(new Event("input"));
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await settle();
  expect(bar.querySelector(".va-find-count")!.textContent).toBe("결과 없음");
  expect(status()).toBe("");
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  expect(bar.hidden).toBe(true);
  expect(bar.querySelector(".va-find-count")!.textContent).toBe("");
});

const openNote = async () => { document.body.replaceChildren(); await viewer.mount(document.body, "note.md"); };
test("only markdown files offer the way back", async () => {
  expect(button("Markdown으로 보기")).toBeUndefined();
  await openNote();
  expect(button("Markdown으로 보기")).toBeDefined();
});
test("a markdown source opens read-only without colours", async () => {
  await openNote();
  expect(source().readOnly).toBe(true);
  expect(source().value).toBe("한글\nline\n");
  expect(document.querySelector<HTMLElement>(".text-stack")!.dataset.highlight).toBeUndefined();
});
test("cancelling the switch keeps the edits", async () => {
  await openNote();
  button("편집").click(); await settle(); edit("mine\n");
  button("Markdown으로 보기").click(); await settle();
  expect(platform.confirmDiscard).toHaveBeenCalledTimes(1);
  expect(openAs).not.toHaveBeenCalled();
  expect(source().value).toBe("mine\n");
  expect(source().readOnly).toBe(false);
});
test("an approved switch is not blocked again", async () => {
  await openNote();
  button("편집").click(); await settle(); edit("mine\n");
  platform.confirmDiscard.mockResolvedValueOnce(true);
  // The browser asks as soon as the address changes, while the switch itself is still running.
  let blocked: boolean | null = null;
  openAs.mockImplementationOnce(() => {
    const leave = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leave);
    blocked = leave.defaultPrevented;
  });
  button("Markdown으로 보기").click(); await settle();
  expect(openAs.mock.calls).toEqual([["note.md", false, 1]]);
  expect(blocked).toBe(false);
});
test("the source starts at the line in the address and hands its own line back", async () => {
  history.replaceState(null, "", "/?line=2");
  try { await openNote(); } finally { history.replaceState(null, "", "/"); }
  expect(scrollToLine.mock.calls).toEqual([[source(), 2]]);
  topLine.mockResolvedValueOnce(7);
  button("Markdown으로 보기").click(); await settle();
  expect(openAs.mock.calls).toEqual([["note.md", false, 7]]);
});
test("without a line in the address the source stays at the top", async () => {
  await openNote();
  expect(scrollToLine).not.toHaveBeenCalled();
});
test("a cp949 markdown source opens by itself and is saved as cp949", async () => {
  disk = new Uint8Array([0xc7, 0xd1, 0x0d, 0x0a]); await openNote();
  expect(source().value).toBe("한\n"); expect(status()).toContain("CP949");
  button("편집").click(); await settle(); edit("한 mine\n");
  expect(status()).toContain("CP949"); // stays while typing
  button("저장").click(); await settle();
  expect([...disk]).toEqual([0xc7, 0xd1, ...new TextEncoder().encode(" mine\r\n")]);
  expect(source().value).toBe("한 mine\n"); expect(await close()).toBe(true);
});
test("a cp949 markdown file that became utf-8 is read as utf-8 again", async () => {
  disk = new Uint8Array([0xc7, 0xd1]); await openNote();
  disk = new TextEncoder().encode("한글"); window.dispatchEvent(new Event("focus")); await settle();
  expect(source().value).toBe("한글"); expect(status()).toBe("");
});
test("other text files still wait for the encoding to be chosen", async () => {
  disk = new Uint8Array([0xc7, 0xd1]); document.body.replaceChildren(); await viewer.mount(document.body, "cp.txt");
  expect(platform.decodeCp949).not.toHaveBeenCalled(); expect(source().value).toBe("");
});
test("the encoding setting shows what was recognised and an explicit choice wins", async () => {
  const { textSettings } = await import("../src/settings/document");
  disk = new Uint8Array([0xc7, 0xd1]); await openNote();
  expect(textSettings()!.encoding()).toBe("cp949");
  await textSettings()!.changeEncoding("utf");
  expect(textSettings()!.encoding()).toBe("utf"); expect(status()).toContain("UTF-8");
  await textSettings()!.changeEncoding("cp949");
  expect(source().value).toBe("한");
});
