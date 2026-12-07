// HWP edit mode: the vendored rhwp-studio in a same-origin frame (studio-host.ts), given a copy of the
// document. The viewer loads this module only when 편집 is pressed. The studio gets the app's single
// rhwp wasm by URL, so no second copy is emitted; the engine's JS stays in the studio's own bundle.
import wasmUrl from "@rhwp/core/rhwp_bg.wasm?url";
import { platform } from "../../../platform";
import { currentMode } from "../../../theme";
import { DISCARD, errorMessage, HWP_HWP3_SAVE_AS } from "../../../ui/strings";
import { openExternalLink } from "../../links";
import type { HwpContainer } from "../guard";
import type { VaHostHandler } from "../studio-ext/contract";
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
  const title = () => { void platform.setWindowTitle((dirty ? "● " : "") + o.name).catch(() => {}); };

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
    o.onExit({ path: o.path, name: o.name, bytes: o.bytes });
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
  const handler: VaHostHandler = {
    run(c) {
      // Saving and opening come with the file commands; until then only 편집 끝내기 does anything.
      if (live && c === "finish") leave().catch(e => { void platform.alert(errorMessage(e)).catch(() => {}); });
    },
    appKey() {},
    openExternal: href => openExternalLink(href),
    disabledReason: () => null,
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
