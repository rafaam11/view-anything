/** Positions in a textarea, measured in a hidden box with its actual fonts and wrapping: the
 * element itself cannot tell where a character or a line sits. Never rewrites the editor or its
 * undo history. */

/** Characters laid out at once. */
const GROUP = 64 * 1024;

interface Measure { mirror: HTMLElement; value: string; wrapped: boolean; left: number; top: number }

/**
 * The line height as the multiple the stylesheet gives. Copied as computed px, the browser rounds a
 * row 1/64 px differently than in the editor, which adds up to many lines in a big file.
 */
function lineHeightOf(style: CSSStyleDeclaration): string {
  const ratio = parseFloat(style.lineHeight) / parseFloat(style.fontSize);
  return style.lineHeight.endsWith("px") && Number.isFinite(ratio) ? String(Number(ratio.toFixed(4))) : style.lineHeight;
}

/** Runs `use` with a measuring box for the editor and removes the box afterwards. */
async function measuring<T>(editor: HTMLTextAreaElement, use: (m: Measure) => Promise<T>): Promise<T> {
  const style = getComputedStyle(editor), mirror = document.createElement("div");
  const left = parseFloat(style.paddingLeft) || 0, right = parseFloat(style.paddingRight) || 0, top = parseFloat(style.paddingTop) || 0;
  const wrapped = editor.wrap !== "off";
  Object.assign(mirror.style, {
    position: "fixed", left: "-100000px", top: "0", visibility: "hidden", pointerEvents: "none",
    width: `${Math.max(1, editor.clientWidth - left - right)}px`, whiteSpace: wrapped ? "pre-wrap" : "pre",
    overflowWrap: "break-word", fontFamily: style.fontFamily, fontSize: style.fontSize, fontWeight: style.fontWeight,
    fontStyle: style.fontStyle, lineHeight: lineHeightOf(style), letterSpacing: style.letterSpacing, tabSize: style.tabSize,
    padding: "0", margin: "0", direction: style.direction,
  });
  document.body.append(mirror);
  try { return await use({ mirror, value: editor.value, wrapped, left, top }); } finally { mirror.remove(); }
}

function heightOf(mirror: HTMLElement, text: string): number {
  mirror.textContent = text;
  return mirror.getBoundingClientRect().height;
}

/** End of the group of whole lines starting at `from`, or -1 when the text ends first. */
function groupEnd(value: string, from: number): number {
  let cut = value.lastIndexOf("\n", from + GROUP) + 1;
  if (cut <= from) cut = value.indexOf("\n", from + GROUP) + 1;
  return cut <= from ? -1 : cut;
}

const nextFrame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

/**
 * A line start at most about one group before `at`, and the height of everything above it; null
 * once `current` says stop. Hard lines wrap independently, so bounded groups are measured one per
 * frame: a large file cannot freeze input on the way to its end.
 */
async function groupBefore({ mirror, value, wrapped }: Measure, at: number, current: () => boolean): Promise<{ from: number; height: number } | null> {
  let from = 0, height = 0;
  if (!wrapped) {
    let lines = 0, next = value.indexOf("\n");
    while (next >= 0 && next < at) { lines++; from = next + 1; next = value.indexOf("\n", from); }
    return { from, height: lines * heightOf(mirror, "M") };
  }
  while (from + GROUP < at) {
    const cut = groupEnd(value, from);
    if (cut < 0 || cut > at) break;
    await nextFrame();
    if (!current()) return null;
    height += heightOf(mirror, value.slice(from, cut)); from = cut;
  }
  return { from, height };
}

/** Selected text to the middle of the view (an explicit search). */
export function revealSelection(editor: HTMLTextAreaElement, at: number, length: number, current = () => true): Promise<boolean> {
  return measuring(editor, async (m) => {
    const { mirror, value, wrapped, left, top } = m;
    const group = await groupBefore(m, at, current);
    if (!group || !current()) return false;
    const selected = document.createElement("span"); selected.textContent = value.slice(at, at + length) || "\u200b";
    const end = value.indexOf("\n", at + length);
    mirror.replaceChildren(document.createTextNode(value.slice(group.from, at)), selected, document.createTextNode(value.slice(at + length, end < 0 ? undefined : end)));
    const bounds = mirror.getBoundingClientRect(), rect = selected.getClientRects()[0]; if (!rect) return false;
    editor.scrollTop = Math.max(0, group.height + top + rect.top - bounds.top - editor.clientHeight / 2);
    editor.scrollLeft = wrapped ? 0 : Math.max(0, left + rect.left - bounds.left - editor.clientWidth / 2);
    return true;
  });
}

/** Puts a 1-based line at the top of the view; false when the reader scrolled or the text changed meanwhile. */
export function scrollToLine(editor: HTMLTextAreaElement, line: number): Promise<boolean> {
  return measuring(editor, async (m) => {
    const { mirror, value, top } = m, before = editor.scrollTop;
    let at = 0;
    for (let n = 1; n < line; n++) {
      const next = value.indexOf("\n", at);
      if (next < 0) break;
      at = next + 1;
    }
    const current = () => editor.scrollTop === before && editor.value === value;
    const group = await groupBefore(m, at, current);
    if (!group || !current()) return false;
    editor.scrollTop = at === 0 ? 0 : top + group.height + heightOf(mirror, value.slice(group.from, at));
    return true;
  });
}

/** The 1-based line at the top of the view. */
export function topLine(editor: HTMLTextAreaElement): Promise<number> {
  return measuring(editor, async ({ mirror, value, wrapped, top }) => {
    // One pixel of slack: the browser rounds scroll positions.
    const y = editor.scrollTop - top + 1;
    if (y <= 1) return 1;
    const total = value.split("\n").length;
    if (!wrapped) return Math.min(total, Math.floor(y / (heightOf(mirror, "M") || 1)) + 1);
    let from = 0, height = 0, line = 1;
    for (;;) {
      const cut = groupEnd(value, from);
      if (cut < 0) break;
      const group = value.slice(from, cut), next = height + heightOf(mirror, group);
      if (next > y) break;
      height = next; from = cut; line += group.split("\n").length - 1;
      await nextFrame();
    }
    const end = groupEnd(value, from), starts = [from];
    for (let i = value.indexOf("\n", from); i >= 0 && (end < 0 || i + 1 < end); i = value.indexOf("\n", i + 1)) starts.push(i + 1);
    // The last line of the group that starts at or above the top edge.
    let low = 0, high = starts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (height + heightOf(mirror, value.slice(from, starts[middle])) <= y) low = middle; else high = middle - 1;
    }
    return line + low;
  });
}
