// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { anchorsIn, lineAt, offsetOf } from "../src/md/source-lines";

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

const anchors = [{ line: 3, y: 100 }, { line: 5, y: 140 }, { line: 25, y: 540 }];

test("lines and positions follow each other between blocks", () => {
  expect([3, 5, 15, 25].map((l) => offsetOf(anchors, l))).toEqual([100, 140, 340, 540]);
  expect([100, 140, 340, 540].map((y) => lineAt(anchors, y))).toEqual([3, 5, 15, 25]);
});

test("a round trip stays on its line even when the browser rounds the position", () => {
  for (let line = 3; line <= 25; line++) {
    for (const off of [-1, 0, 1]) expect(lineAt(anchors, Math.round(offsetOf(anchors, line)) + off)).toBe(line);
  }
});

test("outside the blocks the nearest end counts; without blocks everything is the top", () => {
  expect(offsetOf(anchors, 1)).toBe(0);
  expect(offsetOf(anchors, 99)).toBe(540);
  expect(lineAt(anchors, 0)).toBe(1);
  expect(lineAt(anchors, 9999)).toBe(25);
  expect(offsetOf([], 7)).toBe(0);
  expect(lineAt([], 500)).toBe(1);
});

/** happy-dom has no layout: every shown element gets the position written in `data-y`. */
function layout(html: string): HTMLElement {
  document.body.innerHTML = `<div id="box"><article data-y="0" data-h="900">${html}</article></div>`;
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(function (this: Element) {
    return (this.closest(".hidden") ? [] : [{}]) as unknown as DOMRectList;
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const top = Number((this as HTMLElement).dataset.y ?? 0), height = Number((this as HTMLElement).dataset.h ?? 0);
    return { top, bottom: top + height } as DOMRect;
  });
  return document.querySelector("article")!;
}
const box = () => document.getElementById("box")!;

test("folded blocks and closed details are left out, their summary's block stays", () => {
  const article = layout(`
    <h1 data-line="1" data-y="10"></h1>
    <p data-line="3" data-y="0" class="hidden"></p>
    <details data-line="5" data-y="50"><p data-line="7" data-y="50"></p></details>
    <details open data-line="9" data-y="80"><p data-line="11" data-y="100"></p></details>`);
  expect(anchorsIn(article, box(), 20)).toEqual([
    { line: 1, y: 10 }, { line: 5, y: 50 }, { line: 9, y: 80 }, { line: 11, y: 100 }, { line: 21, y: 900 },
  ]);
});

test("blocks out of source order (footnotes) and nested blocks on one line do not bend the scale", () => {
  const article = layout(`
    <ul><li data-line="4" data-y="40"><p data-line="4" data-y="44"></p></li></ul>
    <p data-line="8" data-y="90"></p>
    <section><ol><li data-line="6" data-y="200"></li></ol></section>`);
  expect(anchorsIn(article, box(), 8)).toEqual([{ line: 4, y: 40 }, { line: 8, y: 90 }, { line: 9, y: 900 }]);
});

test("positions are measured in the scrolled content", () => {
  const article = layout(`<p data-line="2" data-y="30"></p>`);
  box().scrollTop = 70;
  expect(anchorsIn(article, box(), 2)[0]).toEqual({ line: 2, y: 100 });
});
