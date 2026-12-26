// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { isMarkdown, openAs, startLine, viewUrl } from "../src/view-mode";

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

test("the address carries the source line, and the first line needs none", () => {
  const path = "D:\\문서\\a&line=9 #1.md";
  expect(startLine(viewUrl(path, true, 42))).toBe(42);
  expect(new URLSearchParams(viewUrl(path, true, 42)).get("file")).toBe(path);
  for (const line of [undefined, 1, 0, -3, 2.5, Number.NaN]) expect(viewUrl(path, false, line)).toBe(viewUrl(path, false));
  for (const bad of ["", "?line=", "?line=1", "?line=-2", "?line=2.5", "?line=x", "?line=1e3"]) expect(startLine(bad)).toBeNull();
});

test("switching drops the heading in the address", () => {
  // replace, not assign: switching back and forth must not pile up history entries.
  const replace = vi.spyOn(location, "replace").mockImplementation(() => {});
  openAs("D:\\a #1.md", false);
  expect(replace).toHaveBeenCalledTimes(1);
  const target = new URL(String(replace.mock.calls[0][0]), "http://localhost/?file=D%3A%5Ca.md#제목");
  expect([target.pathname, target.hash, target.searchParams.get("file")]).toEqual(["/", "", "D:\\a #1.md"]);
});
