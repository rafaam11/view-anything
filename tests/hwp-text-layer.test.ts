// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";

// happy-dom has no 2D canvas; this one measures 10px per character and records the fonts set.
// Set before the first textLayer call, which keeps the context it gets.
const fonts: string[] = [];
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
  set font(value: string) { fonts.push(value); },
  measureText: (text: string) => ({ width: [...text].length * 10 }),
} as unknown as CanvasRenderingContext2D);
import type { TextRun } from "../src/office/hwp/protocol";
import {
  copiedText, documentText, fontFamily, paragraphRange, segments, selectionGuard, textLayer, wholeDocument,
} from "../src/office/hwp/text-layer";

/** A run at (10, 20) whose characters are `step` px apart unless `charX` says otherwise. */
const run = (text: string, sep: TextRun["sep"] = "", charX?: number[], step = 10): TextRun => {
  const xs = charX ?? Array.from({ length: [...text].length + 1 }, (_, i) => i * step);
  return { text, x: 10, y: 20, w: xs[xs.length - 1], size: 12, charX: xs, font: "돋움", sep };
};
const spansOf = (layer: Element) => [...layer.querySelectorAll<HTMLElement>(":scope > span")];

test("a run becomes a span per word and per stretch of spaces, placed and stretched by the engine's boundaries", () => {
  // 가 나 at 12px each, two spaces of 6px, then 다 14px wide.
  const layer = textLayer([run("가나  다", "", [0, 12, 24, 30, 36, 50])], 0);
  expect(layer.className).toBe("hwp-text");
  const spans = spansOf(layer);
  expect(spans.map(s => s.textContent)).toEqual(["가나", "  ", "다"]);
  expect(spans.map(s => s.style.left)).toEqual(["10px", "34px", "46px"]);
  expect(spans.map(s => s.style.top)).toEqual(["20px", "20px", "20px"]);
  expect(spans.map(s => s.style.fontSize)).toEqual(["12px", "12px", "12px"]);
  // Measured 20, 20 and 10px wide, to be 24, 12 and 14.
  expect(spans.map(s => s.style.transform)).toEqual(["scaleX(1.2)", "scaleX(0.6)", "scaleX(1.4)"]);
  // happy-dom drops the quotes when it reads the style back.
  expect(spans[0].style.fontFamily).toMatch(/^"?돋움"?, sans-serif$/);
  expect(fonts).toContain('12px "돋움", sans-serif');
  // The end marker comes after the spans.
  expect(layer.lastElementChild!.className).toBe("hwp-text-end");
});

test("text stays text, characters outside the BMP count once, and bad boundaries keep the run whole", () => {
  const [tag] = spansOf(textLayer([run("<b>굵게</b>")], 0));
  expect(tag.textContent).toBe("<b>굵게</b>");
  expect(tag.querySelector("b")).toBeNull();

  // 😀 is two UTF-16 units but one boundary step.
  expect(segments(run("😀a b", "", [0, 16, 24, 28, 36]))).toEqual([
    { text: "😀a", left: 0, width: 24 }, { text: " ", left: 24, width: 4 }, { text: "b", left: 28, width: 8 },
  ]);
  // Boundaries that do not fit the text: one span over the run's width, as before.
  const whole = { ...run("가 나"), charX: [0, 40], w: 40 };
  expect(segments(whole)).toEqual([{ text: "가 나", left: 0, width: 40 }]);
  const [span] = spansOf(textLayer([whole], 0));
  expect([span.style.left, span.style.transform]).toEqual(["10px", `scaleX(${40 / 30})`]);
  // No width to match: the span keeps its natural width.
  const [flat] = spansOf(textLayer([{ ...run("빈"), charX: [0, 0], w: 0 }], 0));
  expect(flat.style.transform).toBe("");
});

test("font names cannot end the CSS string; no name falls back to sans-serif", () => {
  expect(fontFamily("함초롬바탕")).toBe('"함초롬바탕", sans-serif');
  expect(fontFamily('a"b\\c\nd')).toBe('"abcd", sans-serif');
  expect(fontFamily("  ")).toBe("sans-serif");
  expect(fontFamily("")).toBe("sans-serif");
});

test("copy joins the selected parts of runs with their separators, and pages with a line break", () => {
  const pages = document.createElement("div");
  pages.append(textLayer([run("첫 칸"), run("둘째 칸", "\t"), run("셋째 칸", "\n")], 0), textLayer([run("가로 쪽")], 1));
  document.body.replaceChildren(pages);
  const spans = pages.querySelectorAll(".hwp-text > span");
  // 첫 / ␠ / 칸 / 둘째 / ␠ / 칸 / 셋째 / ␠ / 칸 | 가로 / ␠ / 쪽
  expect(spans).toHaveLength(12);
  const selection = document.getSelection()!;
  expect(copiedText(null, pages)).toBeNull();
  selection.removeAllRanges();
  expect(copiedText(selection, pages)).toBeNull();

  const range = document.createRange();
  range.setStart(spans[2].firstChild!, 0); range.setEnd(spans[9].firstChild!, 2);
  selection.addRange(range);
  expect(copiedText(selection, pages)).toBe("칸\t둘째 칸\n셋째 칸\n가로");

  selection.removeAllRanges();
  const outside = document.createElement("p"); outside.textContent = "바깥"; document.body.append(outside);
  const away = document.createRange(); away.selectNodeContents(outside);
  selection.addRange(away);
  expect(copiedText(selection, pages)).toBeNull();
  selection.removeAllRanges();
});

test("the document's text is what copying every page would give, and selecting all of the pages is the whole document", () => {
  const document_ = [
    [run("첫 칸"), run("둘째 칸", "\t"), run("셋째 칸", "\n")],
    [], // a page with no text adds nothing, not an empty line
    [run("가로 쪽"), run("이어서", "")],
    [run("끝", "\n")], // a page's first run has no separator before it, whatever it says
  ];
  expect(documentText(document_)).toBe("첫 칸\t둘째 칸\n셋째 칸\n가로 쪽이어서\n끝");
  expect(documentText([])).toBe("");
  expect(documentText([[], []])).toBe("");

  const pages = document.createElement("div");
  pages.append(...document_.map((runs, i) => textLayer(runs, i)));
  document.body.replaceChildren(pages);
  const selection = document.getSelection()!;
  expect(wholeDocument(selection, pages)).toBe(false);
  selection.selectAllChildren(pages);
  expect(wholeDocument(selection, pages)).toBe(true);
  expect(copiedText(selection, pages)).toBe(documentText(document_));
  // Pages emptied and filled again (their elements stay): still the whole document.
  pages.children[0].replaceChildren();
  pages.children[1].replaceChildren(textLayer([run("새로")], 1));
  expect(wholeDocument(selection, pages)).toBe(true);

  // Part of it is not, nor is a selection somewhere else.
  const range = document.createRange();
  range.setStart(pages, 0); range.setEnd(pages, pages.childNodes.length - 1);
  selection.removeAllRanges(); selection.addRange(range);
  expect(wholeDocument(selection, pages)).toBe(false);
  selection.selectAllChildren(document.body);
  expect(wholeDocument(selection, pages)).toBe(false);
  expect(wholeDocument(null, pages)).toBe(false);
  selection.removeAllRanges();
});

test("a paragraph runs from the span after a tab or a line break to the last span joined to it, within one layer", () => {
  const first = textLayer([run("첫 칸"), run("둘째 칸", "\t"), run("셋째 줄", "\n"), run("이어진 글", "")], 0);
  const second = textLayer([run("다음 쪽")], 1);
  const pages = document.createElement("div");
  pages.append(first, second);
  document.body.replaceChildren(pages);
  // 첫 / ␠ / 칸 | 둘째 / ␠ / 칸 | 셋째 / ␠ / 줄 / 이어진 / ␠ / 글
  const spans = spansOf(first);
  const text = (span: Element) => {
    const selection = document.getSelection()!;
    selection.removeAllRanges(); selection.addRange(paragraphRange(span));
    return copiedText(selection, pages);
  };
  expect(text(spans[1])).toBe("첫 칸"); // the layer's first span starts it
  expect(text(spans[3])).toBe("둘째 칸"); // a cell: up to the next tab or line break
  expect(text(spans[5])).toBe("둘째 칸");
  expect(text(spans[11])).toBe("셋째 줄이어진 글"); // the layer's last span ends it, not the next page
  expect(text(spansOf(second)[2])).toBe("다음 쪽");

  // The end marker between the spans, as a drag leaves it: skipped.
  first.insertBefore(first.querySelector(".hwp-text-end")!, spans[8]);
  expect(text(spans[10])).toBe("셋째 줄이어진 글");
  expect(text(spans[6])).toBe("셋째 줄이어진 글");
  document.getSelection()!.removeAllRanges();
});

test("while a drag selects, the end marker follows the end being moved, and only on the layers it reaches", () => {
  const pages = document.createElement("div");
  const first = textLayer([run("첫 칸"), run("둘째 칸", "\t")], 0), second = textLayer([run("가로 쪽")], 1);
  pages.append(first, second);
  document.body.replaceChildren(pages);
  const spans = spansOf(first), end = first.querySelector(".hwp-text-end")!;
  const guard = selectionGuard(pages);
  const selection = document.getSelection()!;
  const select = (from: Node, at: number, to: Node, upTo: number) => {
    selection.removeAllRanges();
    const range = document.createRange(); range.setStart(from, at); range.setEnd(to, upTo);
    selection.addRange(range);
    guard.change(selection);
  };

  // Not dragging (a keyboard selection): nothing moves.
  select(spans[0].firstChild!, 0, spans[3].firstChild!, 1);
  expect(first.lastElementChild).toBe(end);
  expect(first.classList.contains("selecting")).toBe(false);

  guard.down({ button: 2, target: spans[0] } as unknown as PointerEvent);
  expect(first.classList.contains("selecting")).toBe(false);
  guard.down({ button: 0, target: spans[0] } as unknown as PointerEvent);
  expect(first.classList.contains("selecting")).toBe(true);

  // The end in 둘째: the marker goes right after it.
  select(spans[0].firstChild!, 0, spans[3].firstChild!, 1);
  expect(end.previousElementSibling).toBe(spans[3]);
  // The end before 칸's first character: the marker goes before that span.
  select(spans[0].firstChild!, 0, spans[5].firstChild!, 0);
  expect(end.nextElementSibling).toBe(spans[5]);
  // The end stays, the start moves (dragging back past it): the marker goes before the start.
  select(spans[2].firstChild!, 0, spans[5].firstChild!, 0);
  expect(end.nextElementSibling).toBe(spans[2]);
  expect(second.classList.contains("selecting")).toBe(false);

  // Into the second page: it is marked as well; leaving it unmarks it and puts its marker back.
  const other = spansOf(second), otherEnd = second.querySelector(".hwp-text-end")!;
  select(spans[0].firstChild!, 0, other[0].firstChild!, 1);
  expect(second.classList.contains("selecting")).toBe(true);
  expect(otherEnd.previousElementSibling).toBe(other[0]);
  select(spans[0].firstChild!, 0, spans[1].firstChild!, 1);
  expect(second.classList.contains("selecting")).toBe(false);
  expect(second.lastElementChild).toBe(otherEnd);

  // Copy ignores the marker wherever it is.
  expect(copiedText(selection, pages)).toBe("첫 ");

  guard.up();
  expect(first.classList.contains("selecting")).toBe(false);
  expect(first.lastElementChild).toBe(end);
  select(spans[0].firstChild!, 0, spans[3].firstChild!, 1);
  expect(first.lastElementChild).toBe(end);
  selection.removeAllRanges();
});
