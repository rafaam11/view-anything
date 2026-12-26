/**
 * Where a source line sits in the rendered article and back, from the `data-line` marks of
 * render.ts. Between two marked blocks the position is interpolated, so the middle of a long code
 * block is found too.
 */
export interface LineAnchor {
  /** 1-based source line. */
  line: number;
  /** Top of the block inside the scrolled content (px). */
  y: number;
}

/** The marked blocks on screen in reading order, closed by the end of the article. */
export function anchorsIn(article: HTMLElement, scroller: HTMLElement, lines: number): LineAnchor[] {
  const origin = scroller.getBoundingClientRect().top - scroller.scrollTop;
  const anchors: LineAnchor[] = [];
  /** Keeps both scales rising: footnotes are shown out of source order, nested blocks share a line. */
  const add = (line: number, y: number) => {
    const last = anchors[anchors.length - 1];
    if (!last || (line > last.line && y >= last.y)) anchors.push({ line, y });
  };
  for (const block of article.querySelectorAll<HTMLElement>("[data-line]")) {
    // A closed details may still report boxes for its hidden content.
    const closed = block.closest("details:not([open])");
    if ((closed && closed !== block) || block.getClientRects().length === 0) continue;
    add(Number(block.dataset.line), block.getBoundingClientRect().top - origin);
  }
  if (anchors.length) add(lines + 1, article.getBoundingClientRect().bottom - origin);
  return anchors;
}

/** The last pair of anchors around `value`, or the single end it lies beyond. */
function around(anchors: LineAnchor[], key: "line" | "y", value: number): [LineAnchor, LineAnchor] {
  let at = 0;
  while (at + 1 < anchors.length && anchors[at + 1][key] <= value) at++;
  return [anchors[at], anchors[at + 1] ?? anchors[at]];
}

export function offsetOf(anchors: LineAnchor[], line: number): number {
  if (!anchors.length || line < anchors[0].line) return 0;
  const [a, b] = around(anchors, "line", line);
  return a === b ? a.y : a.y + ((line - a.line) / (b.line - a.line)) * (b.y - a.y);
}

/** Rounded, not floored: a scroll position the browser rounded down must stay on its line. */
export function lineAt(anchors: LineAnchor[], y: number): number {
  if (!anchors.length || y < anchors[0].y - 1) return 1;
  const [a, b] = around(anchors, "y", y);
  return a === b || a.y === b.y ? a.line : Math.round(a.line + ((y - a.y) / (b.y - a.y)) * (b.line - a.line));
}
