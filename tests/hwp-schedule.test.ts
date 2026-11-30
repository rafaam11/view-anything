import { expect, test } from "vitest";
import { GAP, layoutPages, MAX_LIVE, PADDING, pageAt, pagesIn, plan, type ScheduleInput } from "../src/office/hwp/schedule";

const A4 = { width: 793, height: 1121 };
const LANDSCAPE = { width: 1121, height: 793 };
const sizes = [A4, LANDSCAPE, A4, A4];
const tops = layoutPages(sizes);

const input = (over: Partial<ScheduleInput>): ScheduleInput => ({
  visible: [], near: [], current: 0, live: new Set(), failed: new Set(), keep: new Set(), pending: null, ...over,
});

test("pages stack with the padding above and a gap between them, landscape pages at their own height", () => {
  expect(tops).toEqual([PADDING, PADDING + 1121 + GAP, PADDING + 1121 + GAP + 793 + GAP, PADDING + 2 * 1121 + 793 + 3 * GAP]);
  expect(layoutPages([])).toEqual([]);
});

test("the page under a point is the last one starting above it; the gap belongs to the page above", () => {
  expect(pageAt(tops, 0)).toBe(0);
  expect(pageAt(tops, PADDING + 1121 + 5)).toBe(0); // in the gap
  expect(pageAt(tops, tops[1])).toBe(1);
  expect(pageAt(tops, 1e9)).toBe(3);
  expect(pageAt([], 100)).toBe(0);
});

test("pages in a band are those that overlap it", () => {
  expect(pagesIn(tops, sizes, 0, 100)).toEqual([0]);
  expect(pagesIn(tops, sizes, tops[1] - 10, tops[1] + 10)).toEqual([1]); // from the gap into page 1
  expect(pagesIn(tops, sizes, tops[1] - GAP - 1, tops[1] + 1)).toEqual([0, 1]);
  expect(pagesIn(tops, sizes, tops[0] + 1121 + 1, tops[1])).toEqual([]); // only the gap
  expect(pagesIn(tops, sizes, 0, 1e9)).toEqual([0, 1, 2, 3]);
});

test("the nearest missing page is asked for first, and nothing while a request is out", () => {
  expect(plan(input({ visible: [2, 3], near: [1], current: 3 })).request).toBe(3);
  expect(plan(input({ visible: [2, 3], near: [1], current: 3, live: new Set([3]) })).request).toBe(2);
  expect(plan(input({ visible: [2, 3], near: [1], current: 3, pending: 3 })).request).toBeNull();
  // Same distance: the page below first, as reading goes down.
  expect(plan(input({ visible: [4], near: [3, 5], current: 4, live: new Set([4]) })).request).toBe(5);
});

test("pages that failed are not asked again", () => {
  const s = plan(input({ visible: [0, 1], current: 0, failed: new Set([0]) }));
  expect(s.target).toEqual([0, 1]);
  expect(s.request).toBe(1);
});

test("the margin fills only what the pages on screen leave, and pages on screen are never dropped", () => {
  const visible = Array.from({ length: MAX_LIVE + 2 }, (_, i) => i);
  const s = plan(input({ visible, near: [MAX_LIVE + 2], current: 0, live: new Set(visible) }));
  expect(s.target).toEqual(visible);
  expect(s.evict).toEqual([]);
  const near = plan(input({ visible: [10], near: [7, 8, 9, 11, 12, 13, 14], current: 10 }));
  expect(near.target).toEqual([10, 11, 9, 12, 8, 13]);
  expect(near.target).toHaveLength(MAX_LIVE);
});

test("live pages out of reach are dropped unless the selection is on them", () => {
  const s = plan(input({ visible: [20], current: 20, live: new Set([1, 2, 20]), keep: new Set([2]) }));
  expect(s.evict).toEqual([1]);
  expect(s.request).toBeNull();
});
