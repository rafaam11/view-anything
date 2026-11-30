// The engine's page SVG goes into the app's own DOM, so it is rebuilt from an allowlist before it
// does: anything not listed is dropped, and what is listed is checked for what it can reach. The
// lists are what rhwp 0.9.1 writes (its templates and the fixtures) intersected with plain static
// SVG; tests/hwp-sanitize.test.ts fails when a new rhwp writes something outside them.

const SVG_NS = "http://www.w3.org/2000/svg";
const XLINK_NS = "http://www.w3.org/1999/xlink";
const XML_NS = "http://www.w3.org/XML/1998/namespace";

/** No script, foreignObject, animation, use, style, feImage or anything else that runs or fetches. */
export const ALLOWED_ELEMENTS: ReadonlySet<string> = new Set([
  "svg", "g", "defs", "clipPath", "mask", "pattern", "marker", "linearGradient", "radialGradient", "stop",
  "filter", "feColorMatrix", "feComponentTransfer", "feFuncR", "feFuncG", "feFuncB", "feFuncA",
  "rect", "path", "line", "polyline", "polygon", "circle", "ellipse", "text", "image", "a",
]);

/**
 * Geometry and paint only: no event handlers, `target`, `class`, `data-*` or `cursor`. Nor
 * `shape-rendering`: the print profile marks lines crispEdges, and WebKitGTK then draws nothing for
 * a stroke thinner than a device pixel, as a 0.48px table border is below 100%. Left out, lines are
 * antialiased as the screen profile draws them.
 */
export const ALLOWED_ATTRIBUTES: ReadonlySet<string> = new Set([
  // Geometry and placement
  "x", "y", "x1", "y1", "x2", "y2", "cx", "cy", "r", "rx", "ry", "fx", "fy", "fr", "width", "height", "d", "points",
  "dx", "dy", "rotate", "textLength", "lengthAdjust", "pathLength", "viewBox", "preserveAspectRatio",
  "transform", "transform-origin",
  // Paint
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray",
  "stroke-dashoffset", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "opacity", "color", "paint-order",
  "vector-effect", "image-rendering", "text-rendering", "color-interpolation-filters",
  "clip-path", "clip-rule", "mask", "filter", "marker-start", "marker-mid", "marker-end", "visibility", "display",
  "overflow",
  // Text
  "font-family", "font-size", "font-weight", "font-style", "font-variant", "font-stretch", "letter-spacing",
  "word-spacing", "text-anchor", "dominant-baseline", "alignment-baseline", "baseline-shift", "text-decoration",
  "writing-mode", "xml:space",
  // Paint servers, markers, clips, masks and filters
  "gradientUnits", "gradientTransform", "spreadMethod", "offset", "stop-color", "stop-opacity", "patternUnits",
  "patternContentUnits", "patternTransform", "markerUnits", "markerWidth", "markerHeight", "refX", "refY", "orient",
  "clipPathUnits", "maskUnits", "maskContentUnits", "filterUnits", "primitiveUnits", "in", "in2", "result", "type",
  "values", "tableValues", "slope", "intercept", "amplitude", "exponent",
  // Checked one by one below
  "id", "href", "style",
]);

/** The only attributes that may hold `url(#id)`, a reference within the same page. */
const REFERENCES = new Set(["fill", "stroke", "clip-path", "mask", "filter", "marker-start", "marker-mid", "marker-end"]);
/** CSS functions that reach nothing outside the page (url is checked on its own). */
const FUNCTIONS = new Set(["url", "matrix", "translate", "scale", "rotate", "skewx", "skewy", "rgb", "rgba", "hsl", "hsla"]);
/** `style=` as rhwp writes it: image smoothing on pictures and horizontal glyph scaling. */
const STYLE_PROPERTIES = new Set(["image-rendering", "scale", "transform-origin", "opacity"]);

const IMAGE_DATA = /^data:image\/(png|jpeg|gif|webp|bmp);base64,[A-Za-z0-9+/=\s]*$/i;
const REFERENCE = /^url\(\s*#([^\s()'"\\]+)\s*\)$/;
const LINK_SCHEMES = new Set(["http:", "https:", "mailto:"]);

/**
 * The page as an element of `target`, or null when it is not an SVG document. Ids get a page
 * prefix (rhwp reuses names such as `body-clip-1` on every page) and references follow them.
 */
export function sanitizePageSvg(svg: string, page: number, target: Document = document): SVGSVGElement | null {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  const root = parsed.documentElement;
  if (!root || root.namespaceURI !== SVG_NS || root.localName !== "svg" || parsed.getElementsByTagName("parsererror").length) return null;
  const prefix = `hwp-p${page}-`;
  clean(root, prefix);
  return target.importNode(root, true) as unknown as SVGSVGElement;
}

function clean(el: Element, prefix: string): void {
  for (const attr of [...el.attributes]) cleanAttribute(el, attr, prefix);
  if (el.localName === "image" && !el.hasAttribute("href")) { el.remove(); return; }
  for (const child of [...el.childNodes]) {
    if (child.nodeType === 1) {
      const c = child as Element;
      if (c.namespaceURI === SVG_NS && ALLOWED_ELEMENTS.has(c.localName)) clean(c, prefix);
      else c.remove();
    } else if (child.nodeType !== 3) {
      child.remove(); // comments, processing instructions, CDATA
    }
  }
}

function cleanAttribute(el: Element, attr: Attr, prefix: string): void {
  const name = attr.namespaceURI === XLINK_NS && attr.localName === "href" ? "href"
    : attr.namespaceURI === XML_NS ? `xml:${attr.localName}`
    : attr.namespaceURI === null ? attr.localName : "";
  const value = attr.value;
  el.removeAttributeNode(attr);
  if (!ALLOWED_ATTRIBUTES.has(name)) return;
  const kept = keep(el.localName, name, value, prefix);
  if (kept === null) return;
  if (name === "xml:space") el.setAttributeNS(XML_NS, "xml:space", kept);
  else el.setAttribute(name, kept);
}

/** The value to write back, or null to leave the attribute out. */
function keep(element: string, name: string, value: string, prefix: string): string | null {
  if (name === "id") return prefix + value;
  if (name === "href") return element === "image" ? (IMAGE_DATA.test(value.trim()) ? value.trim() : null) : element === "a" ? link(value) : null;
  if (name === "style") return style(value);
  // Font names are not fetched, and a presentation attribute cannot reach a second property.
  if (name === "font-family") return value;
  if (value.includes("\\")) return null; // CSS escapes could spell `url(` another way
  for (const [, fn] of value.matchAll(/([A-Za-z-]+)\s*\(/g)) if (!FUNCTIONS.has(fn.toLowerCase())) return null;
  if (!/url\s*\(/i.test(value)) return value;
  if (!REFERENCES.has(name)) return null;
  const ref = value.trim().match(REFERENCE);
  return ref ? `url(#${prefix}${ref[1]})` : null;
}

function link(value: string): string | null {
  try {
    const url = new URL(value.trim());
    return LINK_SCHEMES.has(url.protocol) ? url.href : null;
  } catch {
    return null; // relative, `#bookmark` and malformed links stay inert
  }
}

function style(value: string): string | null {
  const kept: string[] = [];
  for (const declaration of value.split(";")) {
    const at = declaration.indexOf(":");
    if (at < 0) continue;
    const property = declaration.slice(0, at).trim().toLowerCase();
    const v = declaration.slice(at + 1).trim();
    if (STYLE_PROPERTIES.has(property) && /^[\w.%\s-]+$/.test(v)) kept.push(`${property}:${v}`);
  }
  return kept.length ? kept.join(";") : null;
}
