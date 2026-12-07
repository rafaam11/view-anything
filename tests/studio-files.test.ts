// @vitest-environment node
import { join } from "node:path";
import { expect, test } from "vitest";
// @ts-expect-error Node build script tested directly.
import { resolveStudioFile, studioMime } from "../scripts/studio-files.mjs";

test("resolveStudioFile maps /hwp-studio/ URLs into the built studio", () => {
  expect(resolveStudioFile("/r", "/hwp-studio/index.html")).toBe(join("/r", "index.html"));
  expect(resolveStudioFile("/r", "/hwp-studio/index.html?chrome=embed&lang=ko")).toBe(join("/r", "index.html"));
  expect(resolveStudioFile("/r", "/hwp-studio/assets/a.js?v=1")).toBe(join("/r", "assets", "a.js"));
  expect(resolveStudioFile("/r", "/hwp-studio/")).toBe(join("/r", "index.html"));
  expect(resolveStudioFile("/r", "/hwp-studio/fonts/%ED%95%9C.woff2")).toBe(join("/r", "fonts", "한.woff2"));
});

test("resolveStudioFile refuses anything outside the studio or outside its folder", () => {
  expect(resolveStudioFile("/r", "/hwp-studio/../../etc/passwd")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studio/%2e%2e/x")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studio/assets/%2E%2E%2F%2E%2E%2Fx")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studio/..%5C..%5Cx")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studio/assets\\..\\..\\x")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studio/C:%5Cx")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studio/a//b")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studio/%00")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studio/%E0%A4%A")).toBeNull();
  expect(resolveStudioFile("/r", "/other/index.html")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studio")).toBeNull();
  expect(resolveStudioFile("/r", "/hwp-studiox/index.html")).toBeNull();
});

test("studioMime names the types the studio serves", () => {
  expect(studioMime("a.js")).toBe("text/javascript");
  expect(studioMime("f.woff2")).toBe("font/woff2");
  expect(studioMime("index.html")).toBe("text/html");
  expect(studioMime("s.CSS")).toBe("text/css");
  expect(studioMime("x.unknown")).toBe("application/octet-stream");
});
