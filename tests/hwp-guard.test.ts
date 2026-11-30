import { readFileSync } from "node:fs";
import { join } from "node:path";
import JSZip from "jszip";
import { expect, test } from "vitest";
import { checkHwpBytes } from "../src/office/hwp/guard";

const FIX = join(__dirname, "fixtures", "hwp");
const BROKEN = "한글 파일이 손상되었거나 올바른 형식이 아닙니다.";

test("the fixtures are told apart by their bytes", () => {
  expect(checkHwpBytes(new Uint8Array(readFileSync(join(FIX, "sample.hwpx"))))).toBe("hwpx");
  expect(checkHwpBytes(new Uint8Array(readFileSync(join(FIX, "sample.hwp"))))).toBe("hwp");
});

test("an HWP 3 signature passes on to the engine", () => {
  const bytes = new Uint8Array(128);
  bytes.set(new TextEncoder().encode("HWP Document File V3.00 \x1a\x01\x02\x03\x04\x05"));
  expect(checkHwpBytes(bytes)).toBe("hwp3");
});

test("empty, short and foreign bytes are refused", () => {
  expect(() => checkHwpBytes(new Uint8Array(0))).toThrow(BROKEN);
  expect(() => checkHwpBytes(new Uint8Array([0x50, 0x4b]))).toThrow(BROKEN);
  expect(() => checkHwpBytes(new TextEncoder().encode("%PDF-1.7 not a hangul document"))).toThrow(BROKEN);
  expect(() => checkHwpBytes(new TextEncoder().encode("HWP Document"))).toThrow(BROKEN);
});

test("a zip is checked before the engine inflates it", async () => {
  const z = new JSZip();
  z.file("mimetype", "application/hwp+zip");
  const bytes = await z.generateAsync({ type: "uint8array" });
  expect(() => checkHwpBytes(bytes.slice(0, bytes.length - 10))).toThrow(BROKEN);
  // A renamed docx gets past the guard as a zip; the engine then reports what it is.
  z.file("[Content_Types].xml", "<Types/>");
  expect(checkHwpBytes(await z.generateAsync({ type: "uint8array" }))).toBe("hwpx");
});
