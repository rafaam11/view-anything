// Usage: node scripts/make-hwp-fixtures.mjs
// Writes the HWP fixtures in tests/fixtures/hwp/ with @rhwp/core's own editing API (committed):
//   sample.hwpx, sample.hwp  page 1 portrait: "needle desktop test" with a link on "needle"
//                            (https://example.com/a%20b), a 2 x 2 table with text in its cells and
//                            a small PNG picture; page 2 a landscape section with one paragraph.
// The engine writes both formats from the same document, so the two files render alike.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";
import { HwpDocument, initSync, version } from "@rhwp/core";

const out = resolve(fileURLToPath(import.meta.url), "..", "..", "tests", "fixtures", "hwp");
mkdirSync(out, { recursive: true });
initSync({ module: readFileSync(fileURLToPath(import.meta.resolve("@rhwp/core/rhwp_bg.wasm"))) });

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const b of bytes) {
    crc ^= b;
    for (let k = 0; k < 8; k++) crc = crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** An 8-bit RGB gradient PNG. */
function png(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const at = y * (width * 3 + 1) + 1 + x * 3;
      raw[at] = x * 40; raw[at + 1] = y * 40; raw[at + 2] = 200;
    }
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

const chars = text => [...text].length;
const first = "needle desktop test 링크 문장";
const doc = HwpDocument.createEmpty();
doc.createBlankDocument();
doc.insertText(0, 0, 0, first);
doc.insertHyperlinkEx(JSON.stringify({ target: { section: 0, para: 0, cellPath: [] }, start: 0, end: chars("needle"), uri: "https://example.com/a%20b" }));
doc.splitParagraph(0, 0, chars(first));
doc.createTable(0, 1, 0, 2, 2);
for (const [cell, text] of [[0, "첫 칸"], [1, "둘째 칸"], [2, "셋째 칸"], [3, "넷째 칸"]]) doc.insertTextInCell(0, 1, 0, cell, 0, 0, text);
doc.splitParagraph(0, 1, 1);
doc.insertPicture(0, 2, 0, "[]", new Uint8Array(png(6, 6)), 2000, 2000, 6, 6, "png", "sample");
doc.splitParagraph(0, 2, 1);
doc.insertText(0, 3, 0, "가로 쪽");
doc.splitSection(0, 3, 0);
const def = JSON.parse(doc.getPageDef(1));
doc.setPageDef(1, JSON.stringify({ ...def, landscape: true }));

const pages = doc.pageCount();
const sizes = Array.from({ length: pages }, (_, i) => JSON.parse(doc.getPageInfo(i))).map(p => `${p.width}x${p.height}`);
if (pages !== 2 || !(sizes[1].split("x").map(Number).reduce((w, h) => w - h) > 0)) throw new Error(`unexpected layout: ${pages} pages ${sizes.join(", ")}`);
for (const [name, bytes] of [["sample.hwpx", doc.exportHwpx()], ["sample.hwp", doc.exportHwp()]]) {
  writeFileSync(join(out, name), bytes);
  console.log(`${name} ${bytes.length} B (rhwp ${version()}, pages ${sizes.join(", ")})`);
}
doc.free();
