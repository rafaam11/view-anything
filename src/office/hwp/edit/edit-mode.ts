// HWP edit mode: the vendored rhwp-studio in a same-origin frame (studio-host.ts), given a copy of the
// document. The viewer loads this module only when 편집 is pressed. The studio gets the app's single
// rhwp wasm by URL, so no second copy is emitted; the engine's JS stays in the studio's own bundle.
import wasmUrl from "@rhwp/core/rhwp_bg.wasm?url";
import { OPEN_EVENT } from "../../../open-route";
import { platform } from "../../../platform";
import { addRecent } from "../../../recent";
import { currentMode } from "../../../theme";
import {
  DISCARD, errorMessage, HWP_EDIT_CLOSED, HWP_FILE_TYPE, HWP_HWP3_SAVE_AS, HWP_LOSS_CONFIRM, HWP_SAVE_ANYWAY,
  HWP_SAVE_AS_TITLE, HWP_SAVING, HWP_UNVERIFIED,
} from "../../../ui/strings";
import { toast } from "../../../ui/toast";
import { openExternalLink } from "../../links";
import type { HwpContainer } from "../guard";
import { openInWorker } from "../open-worker";
import type { VaFileCommand, VaHostHandler } from "../studio-ext/contract";
import { backupKey, backupName } from "./backup";
import { createSaver, type SaveIo } from "./save";
import { connectStudio, type StudioConnection, StudioConnectError, seedStudioTheme, watchTheme } from "./studio-host";

/** The largest document edit mode takes, the read view's limit. */
export const EDIT_MAX_BYTES = 100 * 1024 * 1024;
/** How long a connected studio has to answer `ready` and open the document. */
export const ENTRY_TIMEOUT_MS = 30_000;

export interface EditOptions {
  path: string;
  name: string;
  bytes: Uint8Array;
  format: HwpContainer;
  /** Edit mode has ended and taken its frame out: the read view comes back with this document. */
  onExit(next: { path: string; name: string; bytes: Uint8Array }): void;
}

export interface EditSession {
  /** Changes the studio has not saved. */
  readonly dirty: boolean;
  /** Ends edit mode, asking first when there are unsaved changes; false when the user stays. */
  leave(): Promise<boolean>;
  /** Ends edit mode at once (the window is closing): no question, no onExit. */
  dispose(): void;
}

/** Rejects with a timeout StudioConnectError when `work` takes longer than `ms`. */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new StudioConnectError("timeout", `the studio did not open the document in ${ms} ms`)), ms);
    work.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

/** 다른 이름으로 저장's suggestion: "<name>-copy.<format>" beside the file. */
function copyPath(path: string, format: "hwp" | "hwpx"): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  const name = path.slice(cut);
  const dot = name.lastIndexOf(".");
  return `${path.slice(0, cut)}${dot > 0 ? name.slice(0, dot) : name}-copy.${format}`;
}

/** What a save reaches outside: the connected studio, the disk and the app's dialogs. */
function saveIo(studio: () => StudioConnection, path: () => string): SaveIo {
  return {
    async exportWithReport(f) {
      const report = studio().host.exportWithReport(f);
      // A copy of this window's own: the export comes from the studio frame.
      return { bytes: new Uint8Array(report.bytes), contentLoss: report.contentLoss };
    },
    studioPageCount: async () => studio().host.pageCount(),
    async verifyPages(b) {
      // The worker takes the buffer it is given, so it gets a copy.
      const { worker, sizes } = await openInWorker(new Uint8Array(b).buffer);
      worker.terminate();
      return sizes.length;
    },
    async backup(p, name, data) {
      await platform.hwpBackup(await backupKey(p), backupName(name, new Date()), data);
    },
    writeChecked: (p, expected, data) => platform.writeFileChecked(p, expected, data),
    writeNew: (p, data) => platform.writeFileNew(p, data),
    read: async p => new Uint8Array(await platform.readFileRaw(p)),
    async notifySaved(fileName) {
      await studio().rpc.call("notifySaved", { fileName });
    },
    // Drafts come with recovery; until then there is none to delete.
    deleteDraft: async () => {},
    pickPath: (_name, format) => platform.saveDialog({
      title: HWP_SAVE_AS_TITLE,
      defaultPath: copyPath(path(), format),
      filters: [{ name: HWP_FILE_TYPE, extensions: format === "hwpx" ? ["hwpx", "hwp"] : ["hwp", "hwpx"] }],
    }),
    confirmLoss: lines => platform.confirmDanger([HWP_LOSS_CONFIRM, ...lines].join("\n"), HWP_SAVE_ANYWAY),
    confirmUnverified: p => platform.confirmDanger(`${HWP_UNVERIFIED}\n${p}`, HWP_SAVE_ANYWAY),
    alert: t => platform.alert(t),
    notice: (t, kind) => platform.notice(t, kind),
    toast: t => toast(t),
    addRecent: p => addRecent(p),
    setTitle: (name, dirty) => { void platform.setWindowTitle((dirty ? "● " : "") + name).catch(() => {}); },
  };
}

/** The commands that wait while a save runs. */
const WAIT_FOR_SAVE: readonly VaFileCommand[] = ["save", "save-as", "finish"];

/**
 * Puts the studio in `root` and opens the document in it. Rejects, with the edit area taken out
 * again, when the studio does not connect or open the document; the caller then shows the read view.
 */
export async function enterEdit(root: HTMLElement, o: EditOptions): Promise<EditSession> {
  if (o.bytes.byteLength > EDIT_MAX_BYTES) throw new Error("한글 파일이 100 MiB를 초과합니다.");

  const container = document.createElement("div"); container.className = "hwp-edit";
  Object.assign(container.style, { flex: "1", minHeight: "0", display: "flex", flexDirection: "column" });
  if (o.format === "hwp3") {
    const banner = document.createElement("div"); banner.className = "va-banner"; banner.dataset.kind = "warning";
    banner.textContent = HWP_HWP3_SAVE_AS;
    container.append(banner);
  }
  root.append(container);

  let dirty = false;
  /** Loaded and not yet ended: the studio's commands are taken. */
  let live = false;
  let closed = false;
  let conn: StudioConnection | null = null;
  let stopTheme = () => {};
  let stopDirty = () => {};
  /** The file the window is on; 다른 이름으로 저장 moves it to the new file. */
  const saver = createSaver({
    path: o.path, name: o.name, base: o.bytes,
    format: o.format === "hwp3" ? "hwp" : o.format,
    saveAsOnly: o.format === "hwp3" ? HWP_HWP3_SAVE_AS : null,
    accepted: null, backedUp: false,
  }, saveIo(() => {
    if (!conn) throw new Error(HWP_EDIT_CLOSED);
    return conn;
  }, () => saver.state.path), () => dirty);
  let saving = false;
  const title = () => { void platform.setWindowTitle((dirty ? "● " : "") + saver.state.name).catch(() => {}); };

  const dispose = () => {
    if (closed) return;
    closed = true; live = false; dirty = false;
    stopTheme(); stopDirty();
    conn?.dispose();
    container.remove();
  };
  const finish = async () => {
    if (dirty && !await platform.confirmDiscard(DISCARD)) return false;
    // The window may have closed while the question was open.
    if (closed) return true;
    dispose();
    const { path, name, base } = saver.state;
    o.onExit({ path, name, bytes: base });
    return true;
  };
  /** The leave in progress: a second 편집 끝내기 while its question is open gets the same answer. */
  let leaving: Promise<boolean> | null = null;
  const leave = (): Promise<boolean> => {
    if (closed) return Promise.resolve(true);
    if (!leaving) {
      const current = finish();
      const done = () => { if (leaving === current) leaving = null; };
      current.then(done, done);
      leaving = current;
    }
    return leaving;
  };
  const failed = (e: unknown) => { void platform.alert(errorMessage(e)).catch(() => {}); };
  /**
   * One save at a time, with the editor out of reach until it ends: an edit typed after the export
   * would not be in the file, yet the studio would count it as saved. Whatever the save did not
   * report itself ends in an alert.
   */
  const runSave = async (work: () => Promise<unknown>) => {
    if (saving) return;
    saving = true;
    container.setAttribute("inert", "");
    try {
      await work();
    } catch (e) {
      await platform.alert(errorMessage(e)).catch(() => {});
    } finally {
      saving = false;
      container.removeAttribute("inert");
      if (!closed) conn?.frame.focus();
    }
  };
  const openBackups = async () => {
    try {
      await platform.openWithDefaultApp(await platform.hwpBackupDir(await backupKey(saver.state.path)));
    } catch (e) {
      failed(e);
    }
  };
  const handler: VaHostHandler = {
    run(c) {
      if (!live || (saving && WAIT_FOR_SAVE.includes(c))) return;
      if (c === "save") void runSave(saver.save);
      else if (c === "save-as") void runSave(saver.saveAs);
      else if (c === "open") window.dispatchEvent(new CustomEvent(OPEN_EVENT));
      else if (c === "open-backups") void openBackups();
      else if (c === "finish") leave().catch(failed);
    },
    appKey() {},
    openExternal: href => openExternalLink(href),
    disabledReason: c => saving && WAIT_FOR_SAVE.includes(c) ? HWP_SAVING : null,
  };

  try {
    seedStudioTheme(localStorage, currentMode());
    const connecting = connectStudio(container, { wasmUrl, handler });
    // The frame is in the container already; it fills what the document bar left.
    const frame = container.querySelector("iframe");
    if (frame) Object.assign(frame.style, { flex: "1", minHeight: "0", width: "100%", border: "0", display: "block" });
    conn = await connecting;
    const { rpc } = conn;
    const copy = o.bytes.slice();
    await within((async () => {
      await rpc.call("ready");
      await rpc.call("loadFile", { data: copy, fileName: o.name, skipUnsavedGuard: true, suppressDialogs: true }, [copy.buffer]);
    })(), ENTRY_TIMEOUT_MS);
    stopTheme = watchTheme(document.documentElement, conn.host, currentMode);
    dirty = conn.host.isDirty();
    stopDirty = conn.host.onDirtyChanged(d => {
      if (closed) return;
      dirty = d;
      title();
    });
  } catch (e) {
    dispose();
    throw e;
  }
  live = true;
  title();
  return { get dirty() { return dirty; }, leave, dispose };
}
