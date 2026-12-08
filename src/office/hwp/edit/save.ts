// The verified save of HWP edit mode. A save exports the studio's document, refuses a loss report it
// cannot read, opens the export again to compare page counts, backs the original up before the
// session's first write over it, writes only over the bytes it read, and reads the file back. Every
// step that reaches outside (studio, disk, dialogs) is injected, so the order is tested without them.
import {
  CONFLICT_EDIT_MODE, errorMessage, HWP_BACKUP_FAILED, HWP_EXPORT_FAILED, HWP_LOSS_SAVE_AS, HWP_LOSS_UNREADABLE,
  HWP_PAGES_DIFFER, HWP_REREAD_DIFFERS, HWP_SAVE_AS_TYPE, HWP_VERIFY_FAILED, SAVED,
} from "../../../ui/strings";
import type { ExportReport } from "../studio-ext/contract";
import { type ContentLossReport, lossKey, lossLines, newLosses, parseLossReport } from "./loss";

export interface SaveState {
  path: string;
  name: string;
  /** The file's bytes as this window last read or wrote them: a write goes ahead only over these. */
  base: Uint8Array;
  format: "hwp" | "hwpx";
  /** Why 저장 has to be 다른 이름으로 저장 (HWP 3, a recovered draft), or null. */
  saveAsOnly: string | null;
  /** Loss keys already accepted; null while the window is on the original file. */
  accepted: Set<string> | null;
  /** The original was backed up in this session. */
  backedUp: boolean;
}

export interface SaveIo {
  exportWithReport(f: "hwp" | "hwpx"): Promise<ExportReport>;
  studioPageCount(): Promise<number>;
  /** The page count of `b` opened again apart from the studio; rejects when it does not open. */
  verifyPages(b: Uint8Array): Promise<number>;
  backup(path: string, name: string, data: Uint8Array): Promise<void>;
  /** Writes `data` when the file still holds `expected`; false when it does not. */
  writeChecked(path: string, expected: Uint8Array, data: Uint8Array): Promise<boolean>;
  /** Writes a file that must not exist yet. */
  writeNew(path: string, data: Uint8Array): Promise<void>;
  read(path: string): Promise<Uint8Array>;
  /** Tells the studio the document is saved under `name`. */
  notifySaved(name: string): Promise<void>;
  deleteDraft(): Promise<void>;
  pickPath(name: string, format: "hwp" | "hwpx"): Promise<string | null>;
  confirmLoss(lines: string[]): Promise<boolean>;
  confirmUnverified(path: string, reason: string): Promise<boolean>;
  alert(t: string): Promise<void>;
  notice(t: string, kind: "info" | "warning"): Promise<void>;
  toast(t: string): void;
  addRecent(path: string): void;
  setTitle(name: string, dirty: boolean): void;
}

export type SaveResult = "saved" | "saved-as" | "unchanged" | "cancelled" | "failed" | "conflict" | "written-unverified";

interface Export { bytes: Uint8Array; report: ContentLossReport; pages: number }

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

const baseName = (path: string) => path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);

/** The format a file name asks for by its extension, or null for any other. */
function formatOf(path: string): "hwp" | "hwpx" | null {
  const name = baseName(path);
  const dot = name.lastIndexOf(".");
  const ext = dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
  return ext === "hwp" || ext === "hwpx" ? ext : null;
}

export function createSaver(state: SaveState, io: SaveIo, dirty: () => boolean): { save(): Promise<SaveResult>; saveAs(): Promise<SaveResult>; readonly state: SaveState } {
  /** The document in `format` with its loss report; null, after an alert, when either is not to be had. */
  async function exportAs(format: "hwp" | "hwpx"): Promise<Export | null> {
    let exported: ExportReport;
    let pages: number;
    try {
      exported = await io.exportWithReport(format);
      pages = await io.studioPageCount();
    } catch (e) {
      await io.alert(`${HWP_EXPORT_FAILED} ${errorMessage(e)}`);
      return null;
    }
    const report = parseLossReport(exported.contentLoss);
    if (!report) {
      await io.alert(HWP_LOSS_UNREADABLE);
      return null;
    }
    return { bytes: exported.bytes, report, pages };
  }

  /** Why the export is not the studio's document, or null when it opens again with the same pages. */
  async function unverified(out: Export): Promise<string | null> {
    let pages: number;
    try {
      pages = await io.verifyPages(out.bytes);
    } catch (e) {
      return `${HWP_VERIFY_FAILED} ${errorMessage(e)}`;
    }
    return pages === out.pages ? null : HWP_PAGES_DIFFER(out.pages, pages);
  }

  /** The file now holds `bytes`: the studio is told, and only then its draft goes. */
  async function commit(bytes: Uint8Array): Promise<void> {
    state.base = bytes;
    let failure: { error: unknown } | null = null;
    try {
      await io.notifySaved(state.name);
      await io.deleteDraft();
    } catch (error) {
      failure = { error };
    }
    io.setTitle(state.name, failure !== null);
    io.toast(SAVED);
    // The file is saved all the same; the studio still counts its changes as unsaved.
    if (failure) await io.alert(errorMessage(failure.error));
  }

  async function save(): Promise<SaveResult> {
    if (!dirty()) return "unchanged";
    const out = await exportAs(state.format);
    if (!out) return "failed";

    const onlyAs = state.saveAsOnly ?? (state.accepted === null && out.report.losses.length > 0 ? HWP_LOSS_SAVE_AS : null);
    if (onlyAs) {
      await io.alert(onlyAs);
      return saveAs();
    }
    // Past 다른 이름으로 저장, only losses not accepted yet are asked about.
    const fresh = state.accepted === null ? [] : newLosses(out.report, state.accepted);
    if (fresh.length > 0) {
      if (!await io.confirmLoss(lossLines(fresh))) return "cancelled";
      state.accepted = new Set(out.report.losses.map(lossKey));
    }

    const why = await unverified(out);
    if (why) {
      await io.alert(why);
      return "failed";
    }
    if (!state.backedUp) {
      try {
        await io.backup(state.path, state.name, state.base);
      } catch (e) {
        await io.alert(`${HWP_BACKUP_FAILED} ${errorMessage(e)}`);
        return "failed";
      }
      state.backedUp = true;
    }

    let written: boolean;
    try {
      written = await io.writeChecked(state.path, state.base, out.bytes);
    } catch (e) {
      await io.alert(errorMessage(e));
      return "failed";
    }
    if (!written) {
      await io.notice(CONFLICT_EDIT_MODE, "warning");
      return "conflict";
    }

    let back: Uint8Array;
    try {
      back = await io.read(state.path);
    } catch (e) {
      // Written but not read back: the next save goes over what was written.
      state.base = out.bytes;
      await io.alert(errorMessage(e));
      return "failed";
    }
    if (!sameBytes(back, out.bytes)) {
      // The changes stay unsaved, and the next save goes over what is on disk now.
      state.base = back;
      await io.alert(HWP_REREAD_DIFFERS);
      return "failed";
    }
    await commit(out.bytes);
    return "saved";
  }

  async function saveAs(): Promise<SaveResult> {
    const path = await io.pickPath(state.name, state.format);
    if (path === null) return "cancelled";
    const format = formatOf(path);
    if (!format) {
      await io.alert(HWP_SAVE_AS_TYPE);
      return "cancelled";
    }
    const out = await exportAs(format);
    if (!out) return "failed";
    if (out.report.losses.length > 0 && !await io.confirmLoss(lossLines(out.report.losses))) return "cancelled";

    const write = async () => {
      try {
        await io.writeNew(path, out.bytes);
        return true;
      } catch (e) {
        await io.alert(errorMessage(e));
        return false;
      }
    };
    const why = await unverified(out);
    if (why) {
      // Written only when asked to, and the window stays on the file it was on.
      if (!await io.confirmUnverified(path, why)) return "cancelled";
      if (!await write()) return "failed";
      io.toast(`${SAVED}: ${path}`);
      return "written-unverified";
    }
    if (!await write()) return "failed";

    let back: Uint8Array;
    try {
      back = await io.read(path);
    } catch (e) {
      await io.alert(errorMessage(e));
      return "failed";
    }
    if (!sameBytes(back, out.bytes)) {
      await io.alert(HWP_REREAD_DIFFERS);
      return "failed";
    }
    Object.assign(state, {
      path, name: baseName(path), format, saveAsOnly: null, accepted: new Set(out.report.losses.map(lossKey)), backedUp: false,
    } satisfies Partial<SaveState>);
    io.addRecent(path);
    await commit(out.bytes);
    return "saved-as";
  }

  return { save, saveAs, state };
}
