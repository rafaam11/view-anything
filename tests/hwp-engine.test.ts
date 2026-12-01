// The real @rhwp/core wasm on the committed fixtures (scripts/make-hwp-fixtures.mjs). These pin
// what the viewer relies on, so a rhwp upgrade that changes it fails here first.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import JSZip from "jszip";
import { beforeAll, expect, test } from "vitest";
import { classifyError, EngineFailure, openDocument, startEngine, textRuns, type HwpPages } from "../src/office/hwp/engine";
import { documentText } from "../src/office/hwp/text-layer";

const FIX = join(__dirname, "fixtures", "hwp");
const fixture = (name: string) => new Uint8Array(readFileSync(join(FIX, name)));

beforeAll(async () => {
  await startEngine(readFileSync(fileURLToPath(import.meta.resolve("@rhwp/core/rhwp_bg.wasm"))));
}, 60_000);

function failure(bytes: Uint8Array): EngineFailure {
  try { openDocument(bytes).close(); } catch (e) { expect(e).toBeInstanceOf(EngineFailure); return e as EngineFailure; }
  throw new Error("opened");
}

/** The FileHeader stream's properties word (HWP 5.0: signature, version, then the flags). */
function withHwpFlags(flags: number): Uint8Array {
  const bytes = fixture("sample.hwp");
  const signature = new TextEncoder().encode("HWP Document File");
  const at = bytes.findIndex((_, i) => signature.every((b, j) => bytes[i + j] === b));
  expect(at).toBeGreaterThan(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  view.setUint32(at + 36, view.getUint32(at + 36, true) | flags, true);
  return bytes;
}

test.each(["sample.hwpx", "sample.hwp"])("%s opens with a portrait and a landscape page", name => {
  const doc = openDocument(fixture(name));
  try {
    expect(doc.format).toBe(name.endsWith("x") ? "hwpx" : "hwp");
    expect(doc.pages).toHaveLength(2);
    const [portrait, landscape] = doc.pages;
    expect(portrait.width).toBeCloseTo(793.33, 1);
    expect(portrait.height).toBeCloseTo(1121.33, 1);
    expect(landscape.width).toBeCloseTo(portrait.height, 5);
    expect(landscape.height).toBeCloseTo(portrait.width, 5);
  } finally { doc.close(); }
});

test("pages render as SVG the size of their placeholder, with the link and selectable text", () => {
  const doc: HwpPages = openDocument(fixture("sample.hwpx"));
  try {
    doc.pages.forEach((size, i) => {
      const { svg } = doc.render(i);
      const root = svg.match(/^<svg [^>]*>/)?.[0] ?? "";
      expect(Number(root.match(/ width="([^"]+)"/)?.[1])).toBeCloseTo(size.width, 5);
      expect(Number(root.match(/ height="([^"]+)"/)?.[1])).toBeCloseTo(size.height, 5);
    });
    const first = doc.render(0);
    expect(first.svg).toContain('<a href="https://example.com/a%20b">');
    // The print profile re-encodes pictures (here the PNG comes out as JPEG).
    expect(first.svg).toMatch(/<image [^>]*href="data:image\/(png|jpeg);base64,/);
    expect(first.text.map(r => r.sep + r.text).join("")).toBe("needle desktop test 링크 문장\n첫 칸\t둘째 칸\n셋째 칸\t넷째 칸");
    expect(first.text[0]).toMatchObject({ x: expect.closeTo(113.4, 1), y: expect.closeTo(132.3, 1), size: expect.closeTo(13.3, 1) });
    // Every run has a boundary per character plus the end, rising from 0 to its width, and a font.
    for (const r of first.text) {
      expect(r.charX, r.text).toHaveLength([...r.text].length + 1);
      expect(r.charX[0], r.text).toBeCloseTo(0, 5);
      expect(r.charX.every((x, i) => i === 0 || x >= r.charX[i - 1]), r.text).toBe(true);
      expect(r.charX.at(-1)!, r.text).toBeCloseTo(r.w, 0);
      expect(r.font, r.text).not.toBe("");
    }
    expect(doc.render(1).text.map(r => r.text)).toEqual(["가로 쪽"]);
    expect(() => doc.render(2)).toThrow();
  } finally { doc.close(); }
});

test.each(["sample.hwpx", "sample.hwp"])("%s gives its whole text before any page is drawn, as its pages' runs join", name => {
  const doc = openDocument(fixture(name));
  try {
    const text = doc.text();
    expect(text).toContain("첫 칸\t둘째 칸\n셋째 칸\t넷째 칸");
    expect(text.endsWith("\n가로 쪽")).toBe(true);
    expect(text).toBe(documentText(doc.pages.map((_, i) => doc.render(i).text)));
  } finally { doc.close(); }
});

test("broken and foreign files are reported as corrupt", async () => {
  const docx = new JSZip();
  docx.file("[Content_Types].xml", "<Types/>");
  docx.file("word/document.xml", "<w:document/>");
  expect(failure(await docx.generateAsync({ type: "uint8array" })).code).toBe("corrupt");
  expect(failure(new Uint8Array(0)).code).toBe("corrupt");
  expect(failure(new TextEncoder().encode("this is not a document at all, just text")).code).toBe("corrupt");
  const hwp = fixture("sample.hwp");
  expect(failure(hwp.slice(0, 1024)).code).toBe("corrupt");
});

test("password documents get their own code", () => {
  const password = failure(withHwpFlags(0x2));
  expect(password.code, password.message).toBe("password");
  expect(password.message).toContain("비밀번호가 필요한 암호 문서");
  // The 배포용 flag alone is not a password document (the fixture has no ViewText streams, so it is corrupt).
  const distributed = failure(withHwpFlags(0x4));
  expect(distributed.code, distributed.message).toBe("corrupt");
  // The DRM flag bit is not what the engine goes by (it looks for the DRM containers themselves),
  // so DRM is pinned by its message below.
});

test("engine messages are classified by what they say", () => {
  expect(classifyError("EMPTY_FILE: 빈 파일(0 바이트)입니다.")).toBe("corrupt");
  expect(classifyError("비밀번호가 필요한 암호 문서입니다")).toBe("password");
  expect(classifyError("지원하지 않는 HWPX 암호화 방식: AES")).toBe("password");
  expect(classifyError("DRM_PROTECTED: DRM/보안 컨테이너로 보호된 문서입니다.")).toBe("drm");
  expect(classifyError("지원하지 않는 HWP 버전: 4.0")).toBe("unsupported");
  expect(classifyError(new Error("RuntimeError: unreachable"))).toBe("read");
});

test("text runs keep paragraphs whole, tab cells apart and skip empty runs", () => {
  const run = (text: string, x: number, y: number, extra: object = {}) => ({ text, x, y, w: 50, h: 13, fontSize: 13, secIdx: 0, paraIdx: 0, ...extra });
  const runs = textRuns([
    run("first line wraps ", 10, 10),
    run("onto the next", 10, 30),
    run("", 10, 50, { paraIdx: 1 }),
    run("A", 10, 70, { paraIdx: 0, parentParaIdx: 2, cellPath: [{ controlIndex: 0, cellIndex: 0, cellParaIndex: 0 }] }),
    run("B", 70, 71, { paraIdx: 0, parentParaIdx: 2, cellPath: [{ controlIndex: 0, cellIndex: 1, cellParaIndex: 0 }] }),
    run("C", 10, 90, { paraIdx: 0, parentParaIdx: 2, cellPath: [{ controlIndex: 0, cellIndex: 2, cellParaIndex: 0 }] }),
    { text: "bad", x: Number.NaN, y: 0, w: 1, h: 1 },
    run("next section", 10, 10, { secIdx: 1 }),
  ]);
  expect(runs.map(r => r.sep + r.text).join("")).toBe("first line wraps onto the next\nA\tB\nC\nnext section");
});

test("text runs take the engine's boundaries and font only when they fit the text", () => {
  const run = (text: string, extra: object) => ({ text, x: 0, y: 0, w: 30, h: 13, fontSize: 13, secIdx: 0, paraIdx: 0, ...extra });
  const [fits, emoji, short, broken, missing] = textRuns([
    run("가 나", { charX: [0, 10, 15, 30], fontFamily: "돋움" }),
    run("😀a", { paraIdx: 1, charX: [0, 20, 30] }), // one boundary step for the surrogate pair
    run("가 나", { paraIdx: 2, charX: [0, 10, 30], fontFamily: 7 }),
    run("가 나", { paraIdx: 3, charX: [0, 10, Number.NaN, 30] }),
    run("가 나", { paraIdx: 4 }),
  ]);
  expect([fits.charX, fits.font]).toEqual([[0, 10, 15, 30], "돋움"]);
  expect(emoji.charX).toEqual([0, 20, 30]);
  for (const r of [short, broken, missing]) expect([r.charX, r.font]).toEqual([[0, 30], ""]);
});
