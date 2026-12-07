import { expect, test } from "vitest";
import { type ContentLossRecord, type ContentLossReport, lossKey, lossLines, newLosses, parseLossReport } from "../src/office/hwp/edit/loss";

const emptied: ContentLossRecord = { code: "binaryContentEmptied", subject: "binaryData", path: "BinData/BIN0001.png", reason: "resourceReadFailedOrLimitExceeded", resourceId: 1 };
const omitted: ContentLossRecord = { code: "controlOmitted", subject: "control", path: "section0/p3/ctrl0", reason: "unsupportedByOutputFormat" };
const reduced: ContentLossRecord = { code: "metadataReduced", subject: "fieldParameters", path: "section0/p5/field1", reason: "rawPassthroughUnavailable" };
const valid: ContentLossReport = { schemaVersion: 1, count: 2, losses: [emptied, omitted] };

test("a report in schema 1 reads back as it was", () => {
  expect(parseLossReport(valid)).toEqual(valid);
  expect(parseLossReport({ schemaVersion: 1, count: 0, losses: [] })).toEqual({ schemaVersion: 1, count: 0, losses: [] });
});

test("the studio's report, with its output format, reads too", () => {
  expect(parseLossReport({ ...valid, outputFormat: "hwpx" })).toEqual(valid);
});

test("a report of another shape is refused rather than read in part", () => {
  const withCode = (code: string) => ({ ...valid, losses: [{ ...emptied, code }, omitted] });
  const withResourceId = (resourceId: unknown) => ({ ...valid, losses: [{ ...emptied, resourceId }, omitted] });
  const withExtraField = { ...valid, losses: [{ ...emptied, note: "x" }, omitted] };
  for (const bad of [
    { ...valid, schemaVersion: 2 }, { ...valid, count: 9 }, withCode("x"), withResourceId(-1), withExtraField,
    withResourceId(1.5), withResourceId("1"), { ...valid, outputFormat: "hml" }, { ...valid, extra: true },
    { ...valid, losses: [{ ...emptied, subject: "x" }, omitted] }, { ...valid, losses: [{ ...emptied, reason: "x" }, omitted] },
    { ...valid, losses: [{ ...emptied, path: 1 }, omitted] }, { ...valid, losses: "x" }, { ...valid, count: "2" },
    null, undefined, "x", [],
  ]) expect(parseLossReport(bad)).toBeNull();
});

test("the key of a loss leaves out where it is", () => {
  expect(lossKey({ ...emptied, path: "a" })).toBe(lossKey({ ...emptied, path: "b" }));
  expect(lossKey(emptied)).not.toBe(lossKey({ ...emptied, resourceId: 2 }));
  expect(lossKey(emptied)).not.toBe(lossKey({ ...emptied, reason: "storedCompressionMismatch" }));
  expect(lossKey(omitted)).not.toBe(lossKey({ ...omitted, resourceId: 0 }));
});

test("new losses are the ones whose key was not accepted", () => {
  expect(newLosses(valid, null)).toEqual([emptied, omitted]);
  expect(newLosses(valid, new Set([lossKey(emptied)]))).toEqual([omitted]);
  expect(newLosses({ ...valid, losses: [{ ...emptied, path: "moved" }, omitted] }, new Set([lossKey(emptied), lossKey(omitted)]))).toEqual([]);
});

test("losses are told as counts by kind", () => {
  expect(lossLines([emptied, emptied, omitted])).toEqual(["첨부 데이터 2개의 내용을 비웁니다", "개체 1개를 뺍니다"]);
  expect(lossLines([reduced, omitted, reduced])).toEqual(["필드 설정 2개의 정보를 줄입니다", "개체 1개를 뺍니다"]);
  expect(lossLines([])).toEqual([]);
});
