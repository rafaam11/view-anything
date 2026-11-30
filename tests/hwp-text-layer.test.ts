// @vitest-environment happy-dom
import { expect, test, vi } from "vitest";

// happy-dom has no 2D canvas; this one measures every run as 50px wide. Set before the first
// textLayer call, which keeps the context it gets.
vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ font: "", measureText: () => ({ width: 50 }) } as unknown as CanvasRenderingContext2D);
import type { TextRun } from "../src/office/hwp/protocol";
import { copiedText, textLayer } from "../src/office/hwp/text-layer";

const run = (text: string, sep: TextRun["sep"] = "", w = 40): TextRun => ({ text, x: 10, y: 20, w, size: 12, sep });

test("runs become transparent spans placed and stretched to the engine's width, as text only", () => {
  const layer = textLayer([run("<b>굵게</b>"), run("빈 폭", "", 0)], 0);
  expect(layer.className).toBe("hwp-text");
  const [first, second] = layer.querySelectorAll("span");
  expect(first.textContent).toBe("<b>굵게</b>");
  expect(first.querySelector("b")).toBeNull();
  expect([first.style.left, first.style.top, first.style.fontSize]).toEqual(["10px", "20px", "12px"]);
  expect(first.style.transform).toBe("scaleX(0.8)");
  expect(second.style.transform).toBe(""); // no width to match
});

test("copy joins the selected parts of runs with their separators, and pages with a line break", () => {
  const pages = document.createElement("div");
  pages.append(textLayer([run("첫 칸"), run("둘째 칸", "\t"), run("셋째 칸", "\n")], 0), textLayer([run("가로 쪽")], 1));
  document.body.replaceChildren(pages);
  const spans = pages.querySelectorAll("span");
  const selection = document.getSelection()!;
  expect(copiedText(null, pages)).toBeNull();
  selection.removeAllRanges();
  expect(copiedText(selection, pages)).toBeNull();

  const range = document.createRange();
  range.setStart(spans[0].firstChild!, 2); range.setEnd(spans[3].firstChild!, 2);
  selection.addRange(range);
  expect(copiedText(selection, pages)).toBe("칸\t둘째 칸\n셋째 칸\n가로");

  selection.removeAllRanges();
  const outside = document.createElement("p"); outside.textContent = "바깥"; document.body.append(outside);
  const away = document.createRange(); away.selectNodeContents(outside);
  selection.addRange(away);
  expect(copiedText(selection, pages)).toBeNull();
  selection.removeAllRanges();
});
