import { expect, test } from "vitest";
import { compareNames } from "../src/image/order";

const sorted = (names: string[]) => names.slice().sort(compareNames);

test("digit runs compare as numbers", () => {
  expect(sorted(["img10.png", "img2.png", "img1.png"])).toEqual(["img1.png", "img2.png", "img10.png"]);
});

test("a bare name comes before its dash and underscore variants, like Explorer", () => {
  expect(compareNames("shot.png", "shot-1.png")).toBeLessThan(0);
  expect(compareNames("shot.png", "shot_1.png")).toBeLessThan(0);
});

test("a numbered copy sorts before the original", () => {
  expect(sorted(["a.png", "a (10).png", "a (2).png"])).toEqual(["a (2).png", "a (10).png", "a.png"]);
});

test("Latin comes before Hangul and Hangul numbers stay numeric", () => {
  expect(compareNames("z.png", "가.png")).toBeLessThan(0);
  expect(sorted(["나10.png", "나9.png"])).toEqual(["나9.png", "나10.png"]);
});

test("case is ignored first and names that only differ by ignored characters stay ordered", () => {
  expect(compareNames("B.png", "a.png")).toBeGreaterThan(0);
  expect(compareNames("a-b.png", "ab.png")).not.toBe(0);
  expect(compareNames("a-b.png", "ab.png")).toBe(-compareNames("ab.png", "a-b.png"));
  expect(compareNames("same.png", "same.png")).toBe(0);
});
