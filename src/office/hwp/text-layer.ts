// The selectable text over an HWP page. rhwp draws each glyph as its own <text> and leaves the
// spaces out, so selecting the SVG would copy words run together. Instead the page gets a layer
// of transparent spans, one per text run, stretched to the run's width (as PDF.js's text layer
// does), and copy joins the selected runs with the separators the engine's layout implies.
import type { TextRun } from "./protocol";

/** The font the spans use; measured with the same one so the stretch lines them up. */
const FONT = "sans-serif";

const runOf = new WeakMap<Element, { sep: TextRun["sep"]; page: number }>();

let context: CanvasRenderingContext2D | null | undefined;
function measure(text: string, size: number): number {
  if (context === undefined) {
    try { context = document.createElement("canvas").getContext("2d"); } catch { context = null; }
  }
  if (!context) return 0;
  context.font = `${size}px ${FONT}`;
  return context.measureText(text).width;
}

export function textLayer(runs: readonly TextRun[], page: number): HTMLElement {
  const layer = document.createElement("div"); layer.className = "hwp-text";
  for (const run of runs) {
    const span = document.createElement("span");
    span.textContent = run.text;
    span.style.left = `${run.x}px`;
    span.style.top = `${run.y}px`;
    span.style.fontSize = `${run.size}px`;
    // Without a canvas (the run's own width unknown) the span keeps the font's natural width.
    const natural = measure(run.text, run.size);
    if (natural > 0 && run.w > 0) span.style.transform = `scaleX(${run.w / natural})`;
    runOf.set(span, { sep: run.sep, page });
    layer.append(span);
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
