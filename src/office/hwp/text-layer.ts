// The selectable text over an HWP page. rhwp draws each glyph as its own <text> and leaves the
// spaces out, so selecting the SVG would copy words run together. Instead the page gets a layer
// of transparent spans stretched over the drawn text (as PDF.js's text layer does), and copy joins
// the selected runs with the separators the engine's layout implies.
//
// One span per run, stretched as a whole, drifts from the glyphs where spacing is uneven (a run
// with condensed letters, or spaces wider than the fallback font's), so each run is split into its
// words and the spaces between them, each placed and stretched by the engine's own character
// boundaries and measured in the run's own font.
import type { TextRun } from "./protocol";

/** What copy needs to know of a span: the separator before it and its page. */
const runOf = new WeakMap<Element, { sep: TextRun["sep"]; page: number }>();

/** The CSS font-family for a run: its own font, then what `.hwp-text` falls back to. */
export function fontFamily(font: string): string {
  // Quotes, backslashes and control characters could end the CSS string early.
  const name = font.replace(/["\\\p{Cc}]/gu, "").trim();
  return name ? `"${name}", sans-serif` : "sans-serif";
}

let context: CanvasRenderingContext2D | null | undefined;
let contextFont = "";
function measure(text: string, font: string): number {
  if (context === undefined) {
    try { context = document.createElement("canvas").getContext("2d"); } catch { context = null; }
  }
  if (!context) return 0;
  // Parsing the font is the costly part of measuring, and a page uses only a few.
  if (font !== contextFont) { context.font = font; contextFont = font; }
  return context.measureText(text).width;
}

/** A word or a stretch of spaces: its text, and where it starts and how wide it is in the run. */
interface Segment { text: string; left: number; width: number }

const SPACE = /\s/u;

export function segments(run: TextRun): Segment[] {
  const chars = [...run.text];
  if (run.charX.length !== chars.length + 1) return [{ text: run.text, left: 0, width: run.w }];
  const out: Segment[] = [];
  let start = 0;
  for (let i = 1; i <= chars.length; i++) {
    if (i < chars.length && SPACE.test(chars[i]) === SPACE.test(chars[start])) continue;
    out.push({ text: chars.slice(start, i).join(""), left: run.charX[start], width: run.charX[i] - run.charX[start] });
    start = i;
  }
  return out;
}

export function textLayer(runs: readonly TextRun[], page: number): HTMLElement {
  const layer = document.createElement("div"); layer.className = "hwp-text";
  for (const run of runs) {
    const family = fontFamily(run.font);
    segments(run).forEach((segment, i) => {
      const span = document.createElement("span");
      span.textContent = segment.text;
      span.style.left = `${run.x + segment.left}px`;
      span.style.top = `${run.y}px`;
      span.style.fontSize = `${run.size}px`;
      span.style.fontFamily = family;
      // Without a canvas (or a width) the span keeps the font's natural width.
      const natural = measure(segment.text, `${run.size}px ${family}`);
      if (natural > 0 && segment.width > 0) span.style.transform = `scaleX(${segment.width / natural})`;
      // The run's separator goes before its first part; its parts join as they are.
      runOf.set(span, { sep: i === 0 ? run.sep : "", page });
      layer.append(span);
    });
  }
  return layer;
}

/**
 * The text a selection within `pages` copies: the selected part of each run, a run's separator
 * before it (none before the first), and a line break between pages. Null when the selection is
 * not within `pages` or reaches no run, so the browser's own copy applies.
 */
export function copiedText(selection: Selection | null, pages: Element): string | null {
  if (!selection?.rangeCount || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0);
  if (!pages.contains(range.commonAncestorContainer)) return null;
  let out = "", page = -1;
  for (const span of pages.querySelectorAll(".hwp-text > span")) {
    const run = runOf.get(span);
    if (!run || !range.intersectsNode(span)) continue;
    const part = document.createRange();
    part.selectNodeContents(span);
    if (range.compareBoundaryPoints(Range.START_TO_START, part) > 0) part.setStart(range.startContainer, range.startOffset);
    if (range.compareBoundaryPoints(Range.END_TO_END, part) < 0) part.setEnd(range.endContainer, range.endOffset);
    const text = part.toString();
    if (!text) continue;
    if (page >= 0) out += run.page !== page ? "\n" : run.sep;
    out += text;
    page = run.page;
  }
  return page >= 0 ? out : null;
}
