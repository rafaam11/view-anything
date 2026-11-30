// Which pages the HWP viewer keeps rendered. Pure arithmetic over the page sizes rather than an
// IntersectionObserver: the pages have fixed sizes from the start, so their positions are known,
// and the choice of what to request and what to drop can be tested without a layout engine.
import type { PageSize } from "./protocol";

/** Rendered pages kept in the document: rhwp pages run to about 1,850 SVG nodes each. */
export const MAX_LIVE = 6;
/** Room around the pages and between them, in page px at 100%. */
export const PADDING = 24;
export const GAP = 24;

/** The top of each page at 100%, in the pages container (padding included). */
export function layoutPages(sizes: readonly PageSize[]): number[] {
  const tops: number[] = [];
  let y = PADDING;
  for (const size of sizes) { tops.push(y); y += size.height + GAP; }
  return tops;
}

/** The page under `y` (100% px): the last page whose top is at or above it, so gaps belong to the page above. */
export function pageAt(tops: readonly number[], y: number): number {
  let lo = 0, hi = tops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= y) lo = mid; else hi = mid - 1;
  }
  return Math.max(0, lo);
}

/** Pages that overlap [from, to) (100% px), in order. */
export function pagesIn(tops: readonly number[], sizes: readonly PageSize[], from: number, to: number): number[] {
  const out: number[] = [];
  for (let i = pageAt(tops, from); i < tops.length && tops[i] < to; i++) if (tops[i] + sizes[i].height > from) out.push(i);
  return out;
}

export interface ScheduleInput {
  /** Pages on screen, then pages within a screen above or below. */
  visible: readonly number[];
  near: readonly number[];
  /** The page at the reading position. */
  current: number;
  live: ReadonlySet<number>;
  /** Pages the engine could not render: not asked again. */
  failed: ReadonlySet<number>;
  /** Pages the selection reaches: dropping them would lose it. */
  keep: ReadonlySet<number>;
  /** The page being rendered now, if any. */
  pending: number | null;
}

export interface Schedule {
  /** Pages that should be shown, nearest first. */
  target: number[];
  /** The next page to ask for, or null (one request at a time). */
  request: number | null;
  /** Live pages to take out of the document. */
  evict: number[];
}

/** Nearest first; at the same distance the page below wins, as reading goes down. */
const order = (current: number) => (a: number, b: number) => rank(a, current) - rank(b, current);
const rank = (page: number, current: number) => Math.abs(page - current) * 2 + (page < current ? 1 : 0);

export function plan(input: ScheduleInput): Schedule {
  const byDistance = order(input.current);
  const visible = [...new Set(input.visible)].sort(byDistance);
  const near = [...new Set(input.near)].filter(p => !visible.includes(p)).sort(byDistance);
  // Everything on screen is shown however many that is; the margin fills what is left.
  const target = [...visible, ...near.slice(0, Math.max(0, MAX_LIVE - visible.length))];
  const wanted = new Set(target);
  const request = input.pending !== null ? null
    : target.find(p => !input.live.has(p) && !input.failed.has(p)) ?? null;
  const evict = [...input.live].filter(p => !wanted.has(p) && !input.keep.has(p));
  return { target, request, evict };
}
