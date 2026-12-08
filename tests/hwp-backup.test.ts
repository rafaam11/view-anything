import { expect, test } from "vitest";
import { backupKey, backupName } from "../src/office/hwp/edit/backup";
import { sha256Hex } from "../src/office/hwp/edit/hash";

test("sha256Hex gives the standard digest of a string and of bytes", async () => {
  expect(await sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
});

test("the backup key is 16 hex digits of the path's hash, so same-named files in two folders keep apart", async () => {
  expect(await backupKey("C:/a/보고서.hwpx")).toMatch(/^[0-9a-f]{16}$/);
  expect(await backupKey("C:/a/보고서.hwpx")).not.toBe(await backupKey("C:/b/보고서.hwpx"));
  expect(await backupKey("C:/a/보고서.hwpx")).toBe((await sha256Hex("C:/a/보고서.hwpx")).slice(0, 16));
});

test("a backup is named after the document and the local time", () => {
  expect(backupName("보고서.hwpx", new Date(2026, 11, 3, 9, 5, 7))).toBe("보고서.20261203-090507.hwpx");
  expect(backupName("report.v2.HWP", new Date(2026, 0, 31, 23, 59, 59))).toBe("report.v2.20260131-235959.hwp");
});

test("a backup name keeps to what the backup folder accepts", () => {
  const now = new Date(2026, 11, 3, 9, 5, 7);
  expect(backupName("회의 10:30.hwp", now)).toBe("회의 10_30.20261203-090507.hwp");
  const long = backupName(`${"가".repeat(90)}.hwpx`, now);
  // 252: room for the `-99` Rust may add after the time when a backup of the same second exists.
  expect(new TextEncoder().encode(long).length).toBeLessThanOrEqual(252);
  expect(long).toMatch(/^가+\.20261203-090507\.hwpx$/);
});
