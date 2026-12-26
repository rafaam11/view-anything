import { expect, test } from "vitest";
import { decodeMarkdown, decodeText, encodeText } from "../src/md/text";
import { MD_READ_ONLY_CP949, MD_READ_ONLY_ENCODING, MD_READ_ONLY_MIXED } from "../src/ui/strings";

const enc = (s: string) => new TextEncoder().encode(s);
const BOM = [0xef, 0xbb, 0xbf];

test("decodeText detects BOM and CRLF, encodeText round-trips bytes", () => {
  const bytes = new Uint8Array([...BOM, ...enc("# 한\r\n\r\nx")]);
  const d = decodeText(bytes);
  expect(d).toMatchObject({ bom: true, eol: "\r\n", text: "# 한\n\nx" });
  expect(d.readOnlyReason).toBeUndefined();
  expect(encodeText(d.text, d)).toEqual(bytes);
});

test("plain LF without BOM round-trips", () => {
  const bytes = enc("a\n\nb\n");
  const d = decodeText(bytes);
  expect(d).toMatchObject({ bom: false, eol: "\n", text: "a\n\nb\n" });
  expect(encodeText(d.text, d)).toEqual(bytes);
});

test("empty input decodes to empty LF text", () => {
  const d = decodeText(new Uint8Array([]));
  expect(d).toMatchObject({ bom: false, eol: "\n", text: "" });
  expect(d.readOnlyReason).toBeUndefined();
  expect(encodeText(d.text, d)).toEqual(new Uint8Array([]));
});

test("non-utf8 bytes are read-only", () => {
  expect(decodeText(new Uint8Array([0xc7, 0xd1])).readOnlyReason).toBeTruthy();
});

test("mixed line endings are read-only (cannot round-trip)", () => {
  expect(decodeText(enc("a\r\nb\nc")).readOnlyReason).toBeTruthy();
  expect(decodeText(enc("a\rb")).readOnlyReason).toBeTruthy();
});

const CP949 = new Uint8Array([0xc7, 0xd1, 0x0d, 0x0a]); // 한 + CRLF
const korean = async () => "한\r\n";

test("cp949 markdown is read as Korean and stays read-only", async () => {
  expect(await decodeMarkdown(CP949, korean)).toMatchObject({ text: "한\n", readOnlyReason: MD_READ_ONLY_CP949 });
});

test("utf-8 never reaches the cp949 decoder, whatever its line endings", async () => {
  const never = async () => { throw new Error("called"); };
  expect((await decodeMarkdown(enc("# 한\n"), never)).readOnlyReason).toBeUndefined();
  expect((await decodeMarkdown(enc("a\r\nb\n"), never)).readOnlyReason).toBe(MD_READ_ONLY_MIXED);
});

test("bytes that are neither, or decode to control characters, keep the lossy text and say so", async () => {
  const refused = await decodeMarkdown(new Uint8Array([0xff, 0xfe, 0x41, 0]), async () => { throw new Error("no"); });
  expect(refused.readOnlyReason).toBe(MD_READ_ONLY_ENCODING);
  expect((await decodeMarkdown(CP949, async () => "\u0000x")).readOnlyReason).toBe(MD_READ_ONLY_ENCODING);
});
