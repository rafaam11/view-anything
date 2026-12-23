// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { isMarkdown, openAs, viewUrl } from "../src/view-mode";

afterEach(() => vi.restoreAllMocks());

test("the address keeps the exact path in both views", () => {
  const path = "D:\\문서 모음\\a&b #1.md";
  const text = new URLSearchParams(viewUrl(path, true)), md = new URLSearchParams(viewUrl(path, false));
  expect([text.get("file"), text.get("text")]).toEqual([path, "1"]);
  expect([md.get("file"), md.get("text")]).toEqual([path, null]);
});

test("only markdown files count as markdown, whatever the case", () => {
  expect(["D:\\a.md", "D:\\README.MD", "D:\\b.markdown"].every(isMarkdown)).toBe(true);
  expect(["D:\\a.txt", "D:\\md", "D:\\x.md\\note"].some(isMarkdown)).toBe(false);
});

test("switching drops the heading in the address so the other view starts at the top", () => {
  const assign = vi.spyOn(location, "assign").mockImplementation(() => {});
  openAs("D:\\a #1.md", false);
  expect(assign).toHaveBeenCalledTimes(1);
  const target = new URL(String(assign.mock.calls[0][0]), "http://localhost/?file=D%3A%5Ca.md#제목");
  expect([target.pathname, target.hash, target.searchParams.get("file")]).toEqual(["/", "", "D:\\a #1.md"]);
});
