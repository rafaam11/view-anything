// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, expect, test } from "vitest";
import { openDocument, startEngine } from "../src/office/hwp/engine";
import { ALLOWED_ATTRIBUTES, ALLOWED_ELEMENTS, sanitizePageSvg } from "../src/office/hwp/sanitize";

const SVG = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
const page = (body: string, n = 3) => sanitizePageSvg(`<svg ${SVG} width="100" height="100">${body}</svg>`, n);
const PNG = "data:image/png;base64,iVBORw0KGgo=";

/** What rhwp writes that the sanitizer drops on purpose (chart styling hooks, markers, crisp lines) or rewrites (xlink:href). */
const DROPPED_ELEMENTS = new Set(["style"]);
const dropped = (name: string) =>
  name === "class" || name.startsWith("data-") || name.startsWith("xmlns") || name === "xlink:href" || name === "shape-rendering";

const rendered: string[] = [];
beforeAll(async () => {
  await startEngine(readFileSync(fileURLToPath(import.meta.resolve("@rhwp/core/rhwp_bg.wasm"))));
  for (const name of ["sample.hwpx", "sample.hwp"]) {
    const doc = openDocument(new Uint8Array(readFileSync(join(__dirname, "fixtures", "hwp", name))));
    try { rendered.push(...doc.pages.map((_, i) => doc.render(i).svg)); } finally { doc.close(); }
  }
}, 60_000);

test("everything rhwp writes for the fixtures is on the allowlists", () => {
  expect(rendered.length).toBe(4);
  const elements = new Set<string>();
  const attributes = new Set<string>();
  for (const svg of rendered) {
    for (const [, tag] of svg.matchAll(/<([A-Za-z][\w:-]*)[\s/>]/g)) elements.add(tag);
    for (const [, attr] of svg.matchAll(/\s([A-Za-z][\w:-]*)="/g)) attributes.add(attr);
  }
  expect([...elements].filter(e => !ALLOWED_ELEMENTS.has(e) && !DROPPED_ELEMENTS.has(e))).toEqual([]);
  expect([...attributes].filter(a => !ALLOWED_ATTRIBUTES.has(a) && !dropped(a))).toEqual([]);
});

test("a fixture page keeps its drawing, link and picture with page-local ids", () => {
  const raw = rendered[0];
  const svg = sanitizePageSvg(raw, 0);
  expect(svg).not.toBeNull();
  const el = svg as SVGSVGElement;
  expect(el.ownerDocument).toBe(document);
  expect(el.querySelectorAll("text").length).toBe([...raw.matchAll(/<text[\s>]/g)].length);
  expect(el.querySelector("a")?.getAttribute("href")).toBe("https://example.com/a%20b");
  expect(el.querySelector("image")?.getAttribute("href")).toMatch(/^data:image\/(png|jpeg);base64,/);
  const ids = new Set([...el.querySelectorAll("[id]")].map(e => e.id));
  expect(ids.size).toBeGreaterThan(0);
  for (const id of ids) expect(id.startsWith("hwp-p0-")).toBe(true);
  const refs = [...el.querySelectorAll("*")].flatMap(e => [...e.attributes].map(a => a.value)).filter(v => v.includes("url("));
  expect(refs.length).toBeGreaterThan(0);
  for (const ref of refs) expect(ids.has(ref.match(/^url\(#(.+)\)$/)?.[1] ?? "")).toBe(true);
  expect(el.querySelector("[class], [data-rhwp-hyperlinks], style")).toBeNull();
});

test("table lines are drawn antialiased, so thin ones stay visible when zoomed out", () => {
  // The print profile marks lines crispEdges; WebKitGTK then drew nothing for a 0.48px border below 100%.
  const raw = rendered[0];
  expect(raw).toContain('shape-rendering="crispEdges"');
  const svg = sanitizePageSvg(raw, 0) as SVGSVGElement;
  const lines = [...svg.querySelectorAll("line")];
  expect(lines.length).toBe([...raw.matchAll(/<line[\s/>]/g)].length);
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) expect(line.getAttribute("stroke-width")).not.toBeNull();
  expect(svg.querySelector("[shape-rendering]")).toBeNull();
});

test("scripts, foreign content, animation and references to other documents are removed", () => {
  const svg = page(`
    <script>alert(1)</script>
    <foreignObject><div xmlns="http://www.w3.org/1999/xhtml">x</div></foreignObject>
    <rect id="r" width="1" height="1"><animate attributeName="x" to="9"/><set attributeName="fill" to="red"/></rect>
    <use href="https://example.com/sprite.svg#a"/>
    <style>rect { fill: url(https://example.com/t) }</style>
    <h:div xmlns:h="http://www.w3.org/1999/xhtml">html</h:div>
    <!-- comment --><?pi data?>
    <g><text x="1" y="2">글자</text></g>`)!;
  expect([...svg.querySelectorAll("*")].map(e => e.localName)).toEqual(["rect", "g", "text"]);
  expect(svg.querySelector("text")?.textContent).toBe("글자");
  expect([...svg.childNodes].some(n => n.nodeType === 8 || n.nodeType === 7)).toBe(false);
});

test("handlers, targets, classes and unknown attributes are removed", () => {
  const svg = page(`<a href="https://example.com/" target="_blank" onclick="x()"><rect onload="x()" class="c" data-x="1" cursor="url(https://example.com/c),auto" width="1" height="2" fill="#123456"/></a>`)!;
  expect([...svg.querySelector("a")!.attributes].map(a => a.name)).toEqual(["href"]);
  expect([...svg.querySelector("rect")!.attributes].map(a => `${a.name}=${a.value}`)).toEqual(["width=1", "height=2", "fill=#123456"]);
});

test("pictures load only from embedded raster data", () => {
  const hrefs = [
    PNG, "data:image/jpeg;base64,/9j/4AAQ", "https://example.com/track.png", "asset://localhost/C%3A/secret.png",
    "file:///C:/secret.png", "javascript:alert(1)", "data:image/svg+xml;base64,PHN2Zz4=", "data:text/html;base64,PGgxPg==",
    "data:image/png,rawnotbase64",
  ];
  const svg = page(hrefs.map(h => `<image width="1" height="1" href="${h}"/>`).join("") + `<image width="1" height="1" xlink:href="${PNG}"/>`)!;
  const kept = [...svg.querySelectorAll("image")];
  expect(kept.map(i => i.getAttribute("href"))).toEqual([PNG, "data:image/jpeg;base64,/9j/4AAQ", PNG]);
  expect(kept.every(i => !i.hasAttributeNS("http://www.w3.org/1999/xlink", "href"))).toBe(true);
});

test("url() reaches only ids in the same page, whatever way it is spelled", () => {
  const svg = page(`<defs><linearGradient id="g"/><clipPath id="c"/></defs>
    <rect id="a" fill="url(#g)" clip-path="url( #c )" width="1" height="1"/>
    <rect id="b" fill="url(https://example.com/x)" stroke="u\\72l(https://example.com/y)" mask="image-set('https://example.com/m' 1x)" width="1" height="1"/>
    <rect id="d" filter="url('#g')" transform="matrix(1 0 0 1 2 3)" width="url(#g)" height="1"/>`, 7)!;
  const a = svg.querySelector("#hwp-p7-a")!;
  expect(a.getAttribute("fill")).toBe("url(#hwp-p7-g)");
  expect(a.getAttribute("clip-path")).toBe("url(#hwp-p7-c)");
  const b = svg.querySelector("#hwp-p7-b")!;
  expect(["fill", "stroke", "mask"].map(n => b.getAttribute(n))).toEqual([null, null, null]);
  const d = svg.querySelector("#hwp-p7-d")!;
  expect(d.getAttribute("filter")).toBeNull(); // quoted reference: not what rhwp writes
  expect(d.getAttribute("transform")).toBe("matrix(1 0 0 1 2 3)");
  expect(d.getAttribute("width")).toBeNull();
  expect(svg.querySelector("#hwp-p7-g")?.localName).toBe("linearGradient");
});

test("inline style keeps only the properties rhwp uses, with plain values", () => {
  const svg = page(`<g id="a" style="image-rendering:pixelated;background:url(https://example.com/x);scale:1.25 1"/>
    <g id="b" style="scale:url(x);behavior:url(y)"/><g id="c" style="opacity:0.5;scale:calc(2)"/>`)!;
  expect(svg.querySelector("#hwp-p3-a")?.getAttribute("style")).toBe("image-rendering:pixelated;scale:1.25 1");
  expect(svg.querySelector("#hwp-p3-b")?.hasAttribute("style")).toBe(false);
  expect(svg.querySelector("#hwp-p3-c")?.getAttribute("style")).toBe("opacity:0.5");
});

test("links keep web and mail addresses; anything else is left inert", () => {
  const links: [string, string | null][] = [
    ["https://example.com/a%20b", "https://example.com/a%20b"],
    ["http://example.com", "http://example.com/"],
    ["mailto:someone@example.com", "mailto:someone@example.com"],
    ["javascript:alert(1)", null],
    [" JavaScript:alert(1)", null],
    ["#bookmark", null],
    ["page.html", null],
    ["file:///C:/Windows/notepad.exe", null],
    ["asset://localhost/x", null],
    ["tauri://localhost/", null],
  ];
  const svg = page(links.map(([href]) => `<a href="${href}"><rect width="1" height="1"/></a>`).join(""))!;
  expect([...svg.querySelectorAll("a")].map(a => a.getAttribute("href"))).toEqual(links.map(([, kept]) => kept));
});

test("documents that are not well-formed SVG are refused", () => {
  expect(sanitizePageSvg("", 0)).toBeNull();
  expect(sanitizePageSvg("<svg", 0)).toBeNull();
  expect(sanitizePageSvg(`<svg ${SVG}><g></svg>`, 0)).toBeNull();
  expect(sanitizePageSvg('<html xmlns="http://www.w3.org/1999/xhtml"><body/></html>', 0)).toBeNull();
  expect(sanitizePageSvg("<svg><rect/></svg>", 0)).toBeNull(); // no SVG namespace
});
