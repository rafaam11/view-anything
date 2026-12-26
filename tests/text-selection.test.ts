// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { revealSelection, scrollToLine, topLine } from "../src/text/selection";
afterEach(()=>{vi.restoreAllMocks();vi.unstubAllGlobals();document.body.replaceChildren();});
test("a large search yields and removes its measurement node when cancelled",async()=>{
  const editor=document.createElement("textarea");editor.wrap="soft";editor.value="line\n".repeat(30000)+"needle";editor.scrollTop=77;document.body.append(editor);
  let resume:FrameRequestCallback=()=>{};
  vi.stubGlobal("requestAnimationFrame",(fn:FrameRequestCallback)=>{resume=fn;return 1;});
  let current=true;const searching=revealSelection(editor,editor.value.indexOf("needle"),6,()=>current);
  expect(document.body.childElementCount).toBe(2);current=false;resume(0);
  expect(await searching).toBe(false);expect(editor.scrollTop).toBe(77);expect(document.body.children.length).toBe(1);expect(document.body.firstElementChild).toBe(editor);
});

/** Lays the measuring box out by hand: rows of 20 px, 10 characters wide while wrapping. */
function layout(wrap: "soft" | "off", value: string) {
  const editor = document.createElement("textarea");
  editor.wrap = wrap; editor.value = value; editor.style.paddingTop = "12px";
  document.body.append(editor);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const text = this.textContent ?? "";
    const rows = (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n");
    const height = text ? rows.reduce((n, row) => n + (wrap === "soft" ? Math.max(1, Math.ceil(row.length / 10)) : 1), 0) * 20 : 0;
    return { height, top: 0 } as DOMRect;
  });
  return editor;
}
const long = "x".repeat(35); // four rows when wrapping
for (const [wrap, tops] of [["soft", [0, 12 + 20, 12 + 100, 12 + 120, 12 + 200]], ["off", [0, 12 + 20, 12 + 40, 12 + 60, 12 + 80]]] as const) {
  test(`lines and scroll positions follow each other (wrap ${wrap})`, async () => {
    const editor = layout(wrap, ["a", long, "", long, "end"].join("\n"));
    for (let line = 1; line <= 5; line++) {
      expect(await scrollToLine(editor, line)).toBe(true);
      expect(editor.scrollTop).toBe(tops[line - 1]);
      expect(await topLine(editor)).toBe(line);
    }
    editor.scrollTop = tops[1] + 10;
    expect(await topLine(editor)).toBe(2);
    expect(document.body.childElementCount).toBe(1);
  });
}
test("a line past the end means the last one", async () => {
  const editor = layout("soft", "a\nb\nc");
  await scrollToLine(editor, 99);
  expect(editor.scrollTop).toBe(12 + 40);
});
test("a far line is measured in groups and given up once the reader scrolls", async () => {
  const editor = layout("soft", "line\n".repeat(40000));
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => frames.push(fn));
  const going = scrollToLine(editor, 39000);
  expect(frames.length).toBe(1);
  editor.scrollTop = 55; frames[0](0);
  expect(await going).toBe(false);
  expect(editor.scrollTop).toBe(55);
  expect(document.body.childElementCount).toBe(1);
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => { fn(0); return 1; });
  expect(await scrollToLine(editor, 39000)).toBe(true);
  expect(editor.scrollTop).toBe(12 + 38999 * 20);
  expect(await topLine(editor)).toBe(39000);
});
test("the measuring box takes the line height as a multiple, like the stylesheet", async () => {
  // As computed px WebView2 rounds each row 1/64 px higher than in the editor: 100+ lines off in a big file.
  const editor = layout("soft", "a\nb\nc");
  editor.style.fontSize = "14px"; editor.style.lineHeight = "22.4px";
  let used = "";
  vi.mocked(Element.prototype.getBoundingClientRect).mockImplementation(function (this: Element) {
    used = (this as HTMLElement).style.lineHeight; return { height: 20, top: 0 } as DOMRect;
  });
  await scrollToLine(editor, 2);
  expect(used).toBe("1.6");
});
