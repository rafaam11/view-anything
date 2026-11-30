import { expect, test } from "vitest";
import { resolveViewer } from "../src/registry";
import { THREE_D_EXTENSIONS } from "../src/three/formats";

test("md and markdown map to md viewer, case-insensitive", () => {
  expect(resolveViewer("C:\\a\\B.MD")).not.toBeNull();
  expect(resolveViewer("/x/y.markdown")).not.toBeNull();
});
test("CSV uses a separate lazy viewer", () => {
  expect(resolveViewer("C:\\a\\B.CSV")).not.toBeNull();
  expect(resolveViewer("a.csv")).not.toBe(resolveViewer("a.md"));
});
test("image extensions share a lazy viewer", () => {
  const png = resolveViewer("a.png");
  expect(png).not.toBeNull();
  for (const ext of ["PNG", "jpg", "jpeg", "webp", "bmp", "gif", "svg"]) expect(resolveViewer(`a.${ext}`)).toBe(png);
});
test("unknown extension returns null", () => {
  expect(resolveViewer("a.xyz")).toBeNull();
  expect(resolveViewer("noext")).toBeNull();
  expect(resolveViewer("C:\\x.y\\noext")).toBeNull();
});
test("every 3D extension maps to the shared 3D viewer loader, case-insensitive", () => {
  const md = resolveViewer("a.md");
  const stl = resolveViewer("a.stl");
  expect(stl).not.toBeNull();
  expect(stl).not.toBe(md);
  for (const ext of THREE_D_EXTENSIONS) {
    expect(resolveViewer(`C:\\m\\part.${ext}`), ext).toBe(stl);
    expect(resolveViewer(`/m/part.${ext.toUpperCase()}`), ext).toBe(stl);
  }
});
test("3D loader resolves to a viewer with mount", async () => {
  const viewer = await resolveViewer("a.glb")!();
  expect(typeof viewer.mount).toBe("function");
});
test("text and code extensions share a viewer without replacing specialized viewers", () => {
  const text = resolveViewer("sample.TXT"); expect(text).not.toBeNull();
  for (const ext of ["log", "ini", "toml", "cpp", "py", "rs", "ts", "xml", "html"]) expect(resolveViewer(`file.${ext}`)).toBe(text);
  for (const ext of ["md", "json", "yaml", "csv", "svg", "pdf", "ply", "docx", "pptx", "xlsx", "hwp", "hwpx"]) expect(resolveViewer(`file.${ext}`)).not.toBe(text);
});
test("hwp and hwpx share one lazy viewer, case-insensitive", () => {
  const hwp = resolveViewer("a.hwp");
  expect(hwp).not.toBeNull();
  for (const name of ["b.HWP", "c.hwpx", "D:\\문서\\e.HWPX"]) expect(resolveViewer(name), name).toBe(hwp);
  expect(hwp).not.toBe(resolveViewer("a.docx"));
});
