// HWP edit mode: the vendored rhwp-studio in a same-origin frame (studio-host.ts), given a copy of the
// document. The viewer loads this module only when 편집 is pressed. The studio gets the app's single
// rhwp wasm by URL, so no second copy is emitted; the engine's JS stays in the studio's own bundle.
import wasmUrl from "@rhwp/core/rhwp_bg.wasm?url";
import { OPEN_EVENT } from "../../../open-route";
import { platform } from "../../../platform";
import { addRecent } from "../../../recent";
import { currentMode } from "../../../theme";
import {
  DISCARD, HWP_EDIT_CLOSED, HWP_FILE_TYPE, HWP_HWP3_SAVE_AS, HWP_LOSS_CONFIRM, HWP_RECOVERED_CHANGED_SAVE_AS,
  HWP_RECOVERED_HWP_SAVE_AS, HWP_SAVE_ANYWAY, HWP_SAVE_AS_TITLE, HWP_SAVING, HWP_UNVERIFIED,
} from "../../../ui/strings";
import { toast } from "../../../ui/toast";
import { openExternalLink } from "../../links";
import { checkHwpBytes, type HwpContainer } from "../guard";
import { openInWorker } from "../open-worker";
import type { VaFileCommand, VaHostHandler } from "../studio-ext/contract";
import { backupKey, backupName } from "./backup";
import { sha256Hex } from "./hash";
import { BEAT_MS, beat, type DraftStore, type FoundDraft, forgetDraft, holdDraft, idbDraftStore, recordDraft } from "./recovery";
import { createSaver, type SaveIo, type SaveResult } from "./save";
import {
  connectStudio, type StudioConnection, StudioConnectError, seedStudioTheme, studioErrorMessage, watchTheme,
} from "./studio-host";

// The viewer words a failed entry with this once the module has loaded.
export { studioErrorMessage } from "./studio-host";

/** The largest document edit mode takes, the read view's limit. */
export const EDIT_MAX_BYTES = 100 * 1024 * 1024;
/** How long a connected studio has to answer `ready` and open the document. */
export const ENTRY_TIMEOUT_MS = 30_000;
/** How long a save's check may take to open an export of this size again; the save stops when it has not. */
export function verifyTimeoutMs(byteLength: number): number {
  return 60_000 + 1_000 * Math.ceil(byteLength / (1024 * 1024));
}
/** How long reading the file again after a conflict may take; past it the window's own bytes are used. */
export const REREAD_TIMEOUT_MS = 30_000;

export interface EditOptions {
  path: string;
  name: string;
  bytes: Uint8Array;
  format: HwpContainer;
  /** A draft to open in place of `bytes`; the file stays the one at `path`. */
  recover?: FoundDraft;
  /** The studio's drafts; the studio's own database when not given. */
  drafts?: DraftStore;
  /**
   * Edit mode has ended and taken its frame out: the read view comes back with this document, in
   * the format it now has (다른 이름으로 저장 may have moved the window to another file).
   */
  onExit(next: { path: string; name: string; bytes: Uint8Array; format: HwpContainer }): void;
}

export interface EditSession {
  /** Changes not saved yet: the studio's, or a recovered draft not saved since. */
  readonly dirty: boolean;
  /** Ends edit mode, asking first when there are unsaved changes; false when the user stays. */
  leave(): Promise<boolean>;
  /** Ends edit mode at once (the window is closing): no question, no onExit. Drafts stay. */
  dispose(): void;
  /** Deletes this session's drafts (the window closes on 닫기). */
  discardDrafts(): Promise<void>;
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

/**
 * The file on disk as the read view would open it, or null when it is too big, not an HWP document
 * any more, cannot be read or takes over REREAD_TIMEOUT_MS. A read finishing late is dropped.
 */
async function rereadDisk(path: string): Promise<{ bytes: Uint8Array; format: HwpContainer } | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), REREAD_TIMEOUT_MS); });
  const read = (async () => {
    if (await platform.fileSize(path) > EDIT_MAX_BYTES) return null;
    const bytes = new Uint8Array(await platform.readFileRaw(path));
    return { bytes, format: checkHwpBytes(bytes) };
  })().catch(() => null);
  try {
    return await Promise.race([read, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** 다른 이름으로 저장's suggestion: "<name>-copy.<format>" beside the file. */
function copyPath(path: string, format: "hwp" | "hwpx"): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
  const name = path.slice(cut);
  const dot = name.lastIndexOf(".");
  return `${path.slice(0, cut)}${dot > 0 ? name.slice(0, dot) : name}-copy.${format}`;
}

/** What a save reaches outside: the connected studio, the disk and the app's dialogs. */
function saveIo(studio: () => StudioConnection, path: () => string, deleteDraft: () => Promise<void>): SaveIo {
  return {
    async exportWithReport(f) {
      const report = studio().host.exportWithReport(f);
      // A copy of this window's own: the export comes from the studio frame.
      return { bytes: new Uint8Array(report.bytes), contentLoss: report.contentLoss };
    },
    studioPageCount: async () => studio().host.pageCount(),
    async verifyPages(b) {
      // The worker takes the buffer it is given, so it gets a copy. One that does not answer in
      // time is terminated, and the save stops unverified.
      const { worker, sizes } = await openInWorker(new Uint8Array(b).buffer, verifyTimeoutMs(b.byteLength));
      worker.terminate();
      return sizes.length;
    },
    async backup(p, name, data) {
      await platform.hwpBackup(await backupKey(await platform.canonicalPath(p)), backupName(name, new Date()), data);
    },
    writeChecked: (p, expected, data) => platform.writeFileChecked(p, expected, data),
    writeNew: (p, data) => platform.writeFileNew(p, data),
    read: async p => new Uint8Array(await platform.readFileRaw(p)),
    async notifySaved(fileName) {
      try {
        await studio().rpc.call("notifySaved", { fileName });
      } catch (e) {
        throw new Error(studioErrorMessage(e));
      }
    },
    deleteDraft,
    pickPath: (_name, format) => platform.saveDialog({
      title: HWP_SAVE_AS_TITLE,
      defaultPath: copyPath(path(), format),
      filters: [{ name: HWP_FILE_TYPE, extensions: format === "hwpx" ? ["hwpx", "hwp"] : ["hwp", "hwpx"] }],
    }),
    confirmLoss: lines => platform.confirmDanger([HWP_LOSS_CONFIRM, ...lines].join("\n"), HWP_SAVE_ANYWAY),
    confirmUnverified: (p, reason) => platform.confirmDanger(`${HWP_UNVERIFIED}\n${reason}\n${p}`, HWP_SAVE_ANYWAY),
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
  /** Shown while the window is on the HWP 3 original; 다른 이름으로 저장 moves it off. */
  let hwp3: HTMLElement | null = null;
  if (o.format === "hwp3") {
    hwp3 = document.createElement("div"); hwp3.className = "va-banner"; hwp3.dataset.kind = "warning";
    hwp3.textContent = HWP_HWP3_SAVE_AS;
    container.append(hwp3);
  }
  root.append(container);

  /** The studio's own unsaved changes. */
  let hostDirty = false;
  /** A recovered draft is unsaved until it is saved, though the studio opened it clean. */
  let pendingRecovery = o.recover !== undefined;
  const dirty = () => hostDirty || pendingRecovery;
  /** Loaded and not yet ended: the studio's commands are taken. */
  let live = false;
  let closed = false;
  let conn: StudioConnection | null = null;
  let stopTheme = () => {};
  let stopDirty = () => {};

  // The studio autosaves the document as a draft under an id its host reports. The session notes
  // each new id under the file, beats for its ids, and deletes only its own (another window may
  // have drafts of the same file).
  const drafts = o.drafts ?? idbDraftStore();
  const own = new Set<string>();
  /** Releases of the Web Locks held for the ids in `own`, which keep other windows from offering them. */
  const holds = new Map<string, () => void>();
  const claim = (id: string) => { own.add(id); holds.set(id, holdDraft(id)); };
  const letGo = (id: string) => { holds.get(id)?.(); holds.delete(id); };
  if (o.recover) claim(o.recover.entry.draftId);
  /** Counts the drops: a hash begun before one is not recorded after it. */
  let epoch = 0;
  /** The hash of the file the drafts are made over: a recovered draft keeps its own; null until hashed. */
  let baseSha: string | null = o.recover?.entry.sha256 ?? null;
  const dropDrafts = async () => {
    epoch++;
    const ids = [...own];
    own.clear();
    baseSha = null;
    for (const id of ids) { letGo(id); forgetDraft(localStorage, id); }
    // A row whose delete fails has no entry left: it is never offered, and the studio's own limit drops it.
    await Promise.all(ids.map(id => drafts.delete(id).catch(() => {})));
  };

  /** The file the window is on; 다른 이름으로 저장 moves it to the new file. */
  const saver = createSaver({
    path: o.path, name: o.name, base: o.bytes,
    format: o.format === "hwp3" ? "hwp" : o.format,
    saveAsOnly: o.format === "hwp3" ? HWP_HWP3_SAVE_AS
      : o.recover && o.format === "hwpx" ? HWP_RECOVERED_HWP_SAVE_AS
      : o.recover?.changed ? HWP_RECOVERED_CHANGED_SAVE_AS : null,
    accepted: null, backedUp: false,
  }, saveIo(() => {
    if (!conn) throw new Error(HWP_EDIT_CLOSED);
    return conn;
  }, () => saver.state.path, async () => {
    pendingRecovery = false;
    await dropDrafts();
  }), dirty);
  let saving = false;
  /** A save found the file changed on disk: 편집 끝내기 reads it again for the read view. */
  let conflicted = false;
  const title = () => { void platform.setWindowTitle((dirty() ? "● " : "") + saver.state.name).catch(() => {}); };

  /** Beats for the session's drafts and notes a draft id it has not seen. */
  const tick = async () => {
    if (closed) return;
    try {
      const now = Date.now();
      for (const id of own) beat(localStorage, id, now);
      const id = live ? conn?.host.currentDraftId() : null;
      if (!id || own.has(id)) return;
      const at = epoch;
      const sha = baseSha ?? await sha256Hex(saver.state.base);
      if (closed || at !== epoch || own.has(id)) return;
      // The window keeps the path it opened; the entry is keyed by the real one.
      const { path, format } = saver.state;
      const key = await platform.canonicalPath(path);
      if (closed || at !== epoch || own.has(id)) return;
      recordDraft(localStorage, { draftId: id, path: key, sha256: sha, format, time: Date.now() });
      beat(localStorage, id, Date.now());
      claim(id);
      baseSha = sha;
    } catch {
      // Storage full or the studio gone: the next beat tries again.
    }
  };
  const timer = setInterval(() => { void tick(); }, BEAT_MS);
  void tick();

  const dispose = () => {
    if (closed) return;
    closed = true; live = false; hostDirty = false; pendingRecovery = false;
    clearInterval(timer);
    for (const id of [...holds.keys()]) letGo(id);
    stopTheme(); stopDirty();
    conn?.dispose();
    container.remove();
  };
  const finish = async () => {
    if (dirty() && !await platform.confirmDiscard(DISCARD)) return false;
    // The window may have closed while the question was open.
    if (closed) return true;
    const { path, name, base, format } = saver.state;
    dispose();
    void dropDrafts();
    // HWP 3 stays HWP 3 until it is saved under another name.
    const own = path === o.path ? o.format : format;
    // After a conflict the read view shows the file as it is now when that is still a document edit
    // mode takes; otherwise the bytes this window last had.
    const now = conflicted ? await rereadDisk(path) : null;
    o.onExit(now ? { path, name, ...now } : { path, name, bytes: base, format: own });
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
  const failed = (e: unknown) => { void platform.alert(studioErrorMessage(e)).catch(() => {}); };
  /**
   * One save at a time, with the editor out of reach until it ends: an edit typed after the export
   * would not be in the file, yet the studio would count it as saved. Whatever the save did not
   * report itself ends in an alert.
   */
  const runSave = async (work: () => Promise<SaveResult>) => {
    if (saving) return;
    saving = true;
    container.setAttribute("inert", "");
    try {
      if (await work() === "conflict") conflicted = true;
    } catch (e) {
      await platform.alert(studioErrorMessage(e)).catch(() => {});
    } finally {
      saving = false;
      container.removeAttribute("inert");
      if (saver.state.path !== o.path) hwp3?.remove();
      if (!closed) conn?.frame.focus();
    }
  };
  const openBackups = async () => {
    try {
      await platform.openWithDefaultApp(await platform.hwpBackupDir(await backupKey(await platform.canonicalPath(saver.state.path))));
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
    // The app's own keys (F11, Ctrl+,, Ctrl+Shift+O) go to this window, where src/main.ts handles them.
    appKey(init) {
      if (!live) return;
      window.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
    },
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
    // A recovered draft opens in place of the file; the saver still writes over the file's bytes.
    const copy = o.recover ? new Uint8Array(o.recover.record.data.slice(0)) : o.bytes.slice();
    await within((async () => {
      await rpc.call("ready");
      await rpc.call("loadFile", { data: copy, fileName: o.name, skipUnsavedGuard: true, suppressDialogs: true }, [copy.buffer]);
    })(), ENTRY_TIMEOUT_MS);
    stopTheme = watchTheme(document.documentElement, conn.host, currentMode);
    hostDirty = conn.host.isDirty();
    stopDirty = conn.host.onDirtyChanged(d => {
      if (closed) return;
      hostDirty = d;
      title();
    });
  } catch (e) {
    dispose();
    throw e;
  }
  live = true;
  title();
  void tick();
  return { get dirty() { return dirty(); }, leave, dispose, discardDrafts: dropDrafts };
}
