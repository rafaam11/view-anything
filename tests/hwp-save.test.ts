import { expect, test, vi } from "vitest";
import { type ContentLossRecord, lossKey, lossLines } from "../src/office/hwp/edit/loss";
import { createSaver, type SaveIo, type SaveState } from "../src/office/hwp/edit/save";
import {
  CONFLICT_EDIT_MODE, HWP_BACKUP_FAILED, HWP_EXPORT_FAILED, HWP_HWP3_SAVE_AS, HWP_LOSS_SAVE_AS, HWP_LOSS_UNREADABLE,
  HWP_PAGES_DIFFER, HWP_REREAD_DIFFERS, HWP_SAVE_AS_TYPE, HWP_VERIFY_FAILED, SAVED,
} from "../src/ui/strings";

const PATH = "C:/docs/보고서.hwpx";
const ORIGINAL = new Uint8Array([1, 2, 3]);
const EXPORTED = new Uint8Array([4, 5, 6, 7]);
const emptied: ContentLossRecord = { code: "binaryContentEmptied", subject: "binaryData", path: "BinData/BIN0001.png", reason: "resourceReadFailedOrLimitExceeded", resourceId: 1 };
const omitted: ContentLossRecord = { code: "controlOmitted", subject: "control", path: "section0/p3/ctrl0", reason: "unsupportedByOutputFormat" };
const report = (...losses: ContentLossRecord[]) => ({ schemaVersion: 1, count: losses.length, losses });

/** A saver over a fake disk holding the document at PATH; every SaveIo member is a mock. */
function setup(o: { state?: Partial<SaveState>; dirty?: boolean } = {}) {
  const disk = new Map<string, Uint8Array>([[PATH, ORIGINAL]]);
  const io = {
    exportWithReport: vi.fn(async (_f: "hwp" | "hwpx") => ({ bytes: EXPORTED.slice(), contentLoss: report() as unknown })),
    studioPageCount: vi.fn(async () => 2),
    verifyPages: vi.fn(async (_b: Uint8Array) => 2),
    backup: vi.fn(async (_path: string, _name: string, _data: Uint8Array) => {}),
    writeChecked: vi.fn(async (path: string, expected: Uint8Array, data: Uint8Array) => {
      const now = disk.get(path);
      if (!now || now.length !== expected.length || now.some((b, i) => b !== expected[i])) return false;
      disk.set(path, data.slice());
      return true;
    }),
    writeNew: vi.fn(async (path: string, data: Uint8Array) => {
      if (disk.has(path)) throw new Error(`${path}: 이미 있습니다`);
      disk.set(path, data.slice());
    }),
    read: vi.fn(async (path: string) => {
      const bytes = disk.get(path);
      if (!bytes) throw new Error(`${path}: 없습니다`);
      return bytes.slice();
    }),
    notifySaved: vi.fn(async (_name: string) => {}),
    deleteDraft: vi.fn(async () => {}),
    pickPath: vi.fn(async (_name: string, _format: "hwp" | "hwpx"): Promise<string | null> => "C:/docs/사본.hwpx"),
    confirmLoss: vi.fn(async (_lines: string[]) => true),
    confirmUnverified: vi.fn(async (_path: string, _reason: string) => false),
    alert: vi.fn(async (_t: string) => {}),
    notice: vi.fn(async (_t: string, _kind: "info" | "warning") => {}),
    toast: vi.fn((_t: string) => {}),
    addRecent: vi.fn((_path: string) => {}),
    setTitle: vi.fn((_name: string, _dirty: boolean) => {}),
  } satisfies SaveIo;
  const state: SaveState = { path: PATH, name: "보고서.hwpx", base: ORIGINAL, format: "hwpx", saveAsOnly: null, accepted: null, backedUp: false, ...o.state };
  const saver = createSaver(state, io, () => o.dirty ?? true);
  const wrote = () => io.writeChecked.mock.calls.length + io.writeNew.mock.calls.length;
  return { disk, io, saver, wrote };
}

test("a document without changes is not saved", async () => {
  const { io, saver } = setup({ dirty: false });
  expect(await saver.save()).toBe("unchanged");
  expect(io.exportWithReport).not.toHaveBeenCalled();
});

test("an export that throws is reported with its cause and nothing is written", async () => {
  const { io, saver, wrote } = setup();
  io.exportWithReport.mockRejectedValue(new Error("wasm"));
  expect(await saver.save()).toBe("failed");
  expect(io.alert).toHaveBeenCalledWith(`${HWP_EXPORT_FAILED} wasm`);
  expect(io.writeChecked).not.toHaveBeenCalled();
  expect(wrote()).toBe(0);
});

test("a loss report of another schema is reported and nothing is written (RF5)", async () => {
  const { io, saver, wrote } = setup();
  io.exportWithReport.mockResolvedValue({ bytes: EXPORTED, contentLoss: { ...report(), schemaVersion: 2 } });
  expect(await saver.save()).toBe("failed");
  expect(io.alert).toHaveBeenCalledWith(HWP_LOSS_UNREADABLE);
  expect(wrote()).toBe(0);
  expect(io.backup).not.toHaveBeenCalled();
});

test("the original with losses can only be saved under another name", async () => {
  const { io, saver, wrote } = setup();
  io.exportWithReport.mockResolvedValue({ bytes: EXPORTED, contentLoss: report(emptied) });
  io.pickPath.mockResolvedValue(null);
  expect(await saver.save()).toBe("cancelled");
  expect(io.alert).toHaveBeenCalledWith(HWP_LOSS_SAVE_AS);
  expect(io.pickPath).toHaveBeenCalledWith("보고서.hwpx", "hwpx");
  expect(io.alert.mock.invocationCallOrder[0]).toBeLessThan(io.pickPath.mock.invocationCallOrder[0]);
  expect(io.writeChecked).not.toHaveBeenCalled();
  expect(io.backup).not.toHaveBeenCalled();
  expect(wrote()).toBe(0);
});

test("an HWP 3 document can only be saved under another name", async () => {
  const { io, saver } = setup({ state: { format: "hwp", saveAsOnly: HWP_HWP3_SAVE_AS, name: "old.hwp", path: "C:/docs/old.hwp" } });
  io.pickPath.mockResolvedValue(null);
  expect(await saver.save()).toBe("cancelled");
  expect(io.alert).toHaveBeenCalledWith(HWP_HWP3_SAVE_AS);
  expect(io.pickPath).toHaveBeenCalledWith("old.hwp", "hwp");
  expect(io.alert.mock.invocationCallOrder[0]).toBeLessThan(io.pickPath.mock.invocationCallOrder[0]);
  expect(io.writeChecked).not.toHaveBeenCalled();
});

test("a document that opens again with another page count is not written", async () => {
  const { io, saver, wrote } = setup();
  io.studioPageCount.mockResolvedValue(4);
  io.verifyPages.mockResolvedValue(3);
  expect(await saver.save()).toBe("failed");
  expect(io.alert).toHaveBeenCalledWith(HWP_PAGES_DIFFER(4, 3));
  expect(io.verifyPages).toHaveBeenCalledWith(EXPORTED);
  expect(wrote()).toBe(0);
  expect(io.backup).not.toHaveBeenCalled();
});

test("a document that does not open again is not written, and the alert says why", async () => {
  const { io, saver, wrote } = setup();
  io.verifyPages.mockRejectedValue(new Error("corrupt"));
  expect(await saver.save()).toBe("failed");
  expect(io.alert).toHaveBeenCalledWith(`${HWP_VERIFY_FAILED} corrupt`);
  expect(wrote()).toBe(0);
});

test("the original is backed up once, before the session's first overwrite", async () => {
  const { io, saver } = setup();
  expect(await saver.save()).toBe("saved");
  expect(await saver.save()).toBe("saved");
  expect(io.backup).toHaveBeenCalledTimes(1);
  expect(io.backup).toHaveBeenCalledWith(PATH, "보고서.hwpx", ORIGINAL);
  expect(io.backup.mock.invocationCallOrder[0]).toBeLessThan(io.writeChecked.mock.invocationCallOrder[0]);
  expect(saver.state.backedUp).toBe(true);
});

test("a backup that fails stops the overwrite, and the alert says why", async () => {
  const { io, saver, wrote } = setup();
  io.backup.mockRejectedValue(new Error("disk full"));
  expect(await saver.save()).toBe("failed");
  expect(io.alert).toHaveBeenCalledWith(`${HWP_BACKUP_FAILED} disk full`);
  expect(wrote()).toBe(0);
  expect(saver.state.backedUp).toBe(false);
});

test("a file changed on disk is not overwritten, and the notice names what edit mode can do", async () => {
  const { disk, io, saver } = setup();
  disk.set(PATH, new Uint8Array([9]));
  expect(await saver.save()).toBe("conflict");
  expect(io.notice).toHaveBeenCalledWith(CONFLICT_EDIT_MODE, "warning");
  // Edit mode has no 다시 읽기.
  expect(CONFLICT_EDIT_MODE).not.toContain("다시 읽");
  expect(io.notifySaved).not.toHaveBeenCalled();
  expect(saver.state.base).toBe(ORIGINAL);
});

test("a write that throws is reported", async () => {
  const { io, saver } = setup();
  io.writeChecked.mockRejectedValue(new Error("C:/docs/보고서.hwpx: 액세스가 거부되었습니다"));
  expect(await saver.save()).toBe("failed");
  expect(io.alert).toHaveBeenCalledWith("C:/docs/보고서.hwpx: 액세스가 거부되었습니다");
  expect(io.notifySaved).not.toHaveBeenCalled();
});

test("a file that reads back otherwise keeps the changes unsaved, against what is on disk now", async () => {
  const { io, saver } = setup();
  const other = new Uint8Array([4, 5, 6, 0]);
  io.read.mockResolvedValue(other);
  expect(await saver.save()).toBe("failed");
  expect(io.alert).toHaveBeenCalledWith(HWP_REREAD_DIFFERS);
  expect(saver.state.base).toEqual(other);
  expect(io.notifySaved).not.toHaveBeenCalled();
  expect(io.deleteDraft).not.toHaveBeenCalled();
  expect(io.toast).not.toHaveBeenCalled();
});

test("a verified save writes over the file and marks the document saved", async () => {
  const { disk, io, saver } = setup();
  expect(await saver.save()).toBe("saved");
  expect(io.exportWithReport).toHaveBeenCalledWith("hwpx");
  expect(io.writeChecked).toHaveBeenCalledWith(PATH, ORIGINAL, EXPORTED);
  expect(io.read).toHaveBeenCalledWith(PATH);
  expect(disk.get(PATH)).toEqual(EXPORTED);
  expect(saver.state.base).toEqual(EXPORTED);
  expect(io.notifySaved).toHaveBeenCalledWith("보고서.hwpx");
  expect(io.deleteDraft).toHaveBeenCalled();
  expect(io.setTitle).toHaveBeenCalledWith("보고서.hwpx", false);
  expect(io.toast).toHaveBeenCalledWith(SAVED);
  expect(io.alert).not.toHaveBeenCalled();
  expect(saver.state.accepted).toBeNull();
});

test("a save the studio is not told of is still a save, and says what went wrong", async () => {
  const { io, saver } = setup();
  io.notifySaved.mockRejectedValue(new Error("the studio did not answer"));
  expect(await saver.save()).toBe("saved");
  expect(saver.state.base).toEqual(EXPORTED);
  expect(io.toast).toHaveBeenCalledWith(SAVED);
  expect(io.alert).toHaveBeenCalledWith("the studio did not answer");
  expect(io.setTitle).toHaveBeenCalledWith("보고서.hwpx", true);
  expect(io.deleteDraft).not.toHaveBeenCalled();
});

test("save as takes only HWP and HWPX names, and a cancelled dialog saves nothing", async () => {
  const { io, saver, wrote } = setup();
  io.pickPath.mockResolvedValueOnce("C:/docs/보고서.docx");
  expect(await saver.saveAs()).toBe("cancelled");
  expect(io.alert).toHaveBeenCalledWith(HWP_SAVE_AS_TYPE);
  io.pickPath.mockResolvedValueOnce(null);
  expect(await saver.saveAs()).toBe("cancelled");
  expect(io.exportWithReport).not.toHaveBeenCalled();
  expect(wrote()).toBe(0);
});

test("save as writes a new file in the format of its name and moves the window to it", async () => {
  const { disk, io, saver } = setup({ state: { format: "hwp", saveAsOnly: HWP_HWP3_SAVE_AS, name: "old.hwp", path: "C:/docs/old.hwp", backedUp: true } });
  io.pickPath.mockResolvedValue("C:/docs/새 문서.HWPX");
  io.exportWithReport.mockResolvedValue({ bytes: EXPORTED, contentLoss: report(omitted) });
  expect(await saver.saveAs()).toBe("saved-as");
  expect(io.exportWithReport).toHaveBeenCalledWith("hwpx");
  expect(io.confirmLoss).toHaveBeenCalledWith(lossLines([omitted]));
  expect(io.writeNew).toHaveBeenCalledWith("C:/docs/새 문서.HWPX", EXPORTED);
  expect(disk.get("C:/docs/새 문서.HWPX")).toEqual(EXPORTED);
  expect(io.backup).not.toHaveBeenCalled();
  expect(saver.state).toEqual({
    path: "C:/docs/새 문서.HWPX", name: "새 문서.HWPX", base: EXPORTED, format: "hwpx",
    saveAsOnly: null, accepted: new Set([lossKey(omitted)]), backedUp: false,
  });
  expect(io.notifySaved).toHaveBeenCalledWith("새 문서.HWPX");
  expect(io.deleteDraft).toHaveBeenCalled();
  expect(io.addRecent).toHaveBeenCalledWith("C:/docs/새 문서.HWPX");
  expect(io.setTitle).toHaveBeenCalledWith("새 문서.HWPX", false);
  expect(io.toast).toHaveBeenCalledWith(SAVED);
});

test("save as lists every loss and saves nothing when that is cancelled", async () => {
  const { io, saver, wrote } = setup();
  io.exportWithReport.mockResolvedValue({ bytes: EXPORTED, contentLoss: report(emptied, omitted) });
  io.confirmLoss.mockResolvedValue(false);
  expect(await saver.saveAs()).toBe("cancelled");
  expect(io.confirmLoss).toHaveBeenCalledWith(lossLines([emptied, omitted]));
  expect(wrote()).toBe(0);
  expect(saver.state.path).toBe(PATH);
});

test("after save as, a save asks only about losses that were not accepted yet", async () => {
  const { io, saver } = setup();
  io.exportWithReport.mockResolvedValue({ bytes: EXPORTED, contentLoss: report(emptied) });
  expect(await saver.save()).toBe("saved-as");
  expect(io.alert).toHaveBeenCalledWith(HWP_LOSS_SAVE_AS);
  expect(io.confirmLoss).toHaveBeenCalledTimes(1);

  // The same loss, at another place in the document: no question.
  io.exportWithReport.mockResolvedValue({ bytes: new Uint8Array([8]), contentLoss: report({ ...emptied, path: "BinData/BIN0002.png" }) });
  expect(await saver.save()).toBe("saved");
  expect(io.confirmLoss).toHaveBeenCalledTimes(1);
  expect(io.backup).toHaveBeenCalledWith("C:/docs/사본.hwpx", "사본.hwpx", EXPORTED);

  // A new kind of loss: asked about alone, and nothing is written when cancelled.
  io.exportWithReport.mockResolvedValue({ bytes: new Uint8Array([9]), contentLoss: report(emptied, omitted) });
  io.confirmLoss.mockResolvedValue(false);
  const writes = io.writeChecked.mock.calls.length;
  expect(await saver.save()).toBe("cancelled");
  expect(io.confirmLoss).toHaveBeenLastCalledWith(lossLines([omitted]));
  expect(io.writeChecked).toHaveBeenCalledTimes(writes);

  // Accepted: the set becomes this save's losses.
  io.confirmLoss.mockResolvedValue(true);
  expect(await saver.save()).toBe("saved");
  expect(saver.state.accepted).toEqual(new Set([lossKey(emptied), lossKey(omitted)]));
});

test("save as of a document that cannot be verified writes it only when asked to, and stays on the original", async () => {
  const { disk, io, saver } = setup();
  io.verifyPages.mockRejectedValue(new Error("corrupt"));
  expect(await saver.saveAs()).toBe("cancelled");
  expect(io.confirmUnverified).toHaveBeenCalledWith("C:/docs/사본.hwpx", `${HWP_VERIFY_FAILED} corrupt`);
  expect(io.writeNew).not.toHaveBeenCalled();

  io.confirmUnverified.mockResolvedValue(true);
  expect(await saver.saveAs()).toBe("written-unverified");
  expect(io.writeNew).toHaveBeenCalledWith("C:/docs/사본.hwpx", EXPORTED);
  expect(disk.get("C:/docs/사본.hwpx")).toEqual(EXPORTED);
  expect(io.toast).toHaveBeenCalledWith(expect.stringContaining("C:/docs/사본.hwpx"));
  expect(io.addRecent).not.toHaveBeenCalled();
  expect(io.notifySaved).not.toHaveBeenCalled();
  expect(saver.state.path).toBe(PATH);
  expect(saver.state.base).toBe(ORIGINAL);
});

test("save as to a page count that differs is treated as unverified", async () => {
  const { io, saver } = setup();
  io.verifyPages.mockResolvedValue(5);
  expect(await saver.saveAs()).toBe("cancelled");
  expect(io.confirmUnverified).toHaveBeenCalledWith("C:/docs/사본.hwpx", expect.stringMatching(/\S/));
  expect(io.writeNew).not.toHaveBeenCalled();
});

test("save as onto a file that exists is reported and leaves the window as it was", async () => {
  const { io, saver } = setup();
  io.pickPath.mockResolvedValue(PATH);
  expect(await saver.saveAs()).toBe("failed");
  expect(io.alert).toHaveBeenCalledWith(`${PATH}: 이미 있습니다`);
  expect(saver.state.path).toBe(PATH);
  expect(io.addRecent).not.toHaveBeenCalled();
});
