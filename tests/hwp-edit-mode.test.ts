// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { FromWorker, ToWorker } from "../src/office/hwp/protocol";
import type { VaHostHandler } from "../src/office/hwp/studio-ext/contract";

const state = vi.hoisted(() => ({
  bytes: new Uint8Array(),
  size: -1,
  alerts: [] as string[],
  titles: [] as string[],
  asked: [] as [string, string | undefined][],
  answer: true,
  /** Takes the place of `answer` when set: a question left open, or one that fails. */
  decide: null as null | (() => Promise<boolean>),
  opened: [] as string[],
  close: null as null | (() => Promise<boolean>),
  /** Backups asked for, as [key, name]. */
  backups: [] as [string, string][],
  /** Holds a backup until it settles; null lets it through at once. */
  hold: null as null | Promise<void>,
  /** The 다른 이름으로 저장 dialog; null when it is cancelled. */
  pick: null as null | (() => Promise<string | null>),
  /** Backup folders asked for (by key), and what was opened with the default app. */
  dirs: [] as string[],
  shown: [] as string[],
  /** Warning and info notices, as [text, kind]. */
  notices: [] as [string, string][],
  /** The file cannot be read (it was deleted, or the disk is gone). */
  readFails: false,
  /** Questions asked with confirmDanger, as [text, label]. */
  dangers: [] as [string, string | undefined][],
  /** readFileRaw never answers. */
  readHangs: false,
  /** How many times the file was read. */
  reads: 0,
  /** The real path of a path the window was opened with, when it differs. */
  canon: {} as Record<string, string>,
}));
vi.mock("../src/platform", () => ({ platform: {
  fileSize: async () => state.size >= 0 ? state.size : state.bytes.length,
  readFileRaw: async () => {
    state.reads++;
    if (state.readHangs) return new Promise<ArrayBuffer>(() => {});
    if (state.readFails) throw new Error("the file is gone");
    return state.bytes.slice().buffer;
  },
  notice: async (message: string, kind: string) => { state.notices.push([message, kind]); },
  hwpBackup: async (key: string, name: string) => {
    state.backups.push([key, name]);
    await state.hold;
    return `C:\\backups\\${key}\\${name}`;
  },
  writeFileChecked: async (_path: string, expected: Uint8Array, data: Uint8Array) => {
    if (expected.length !== state.bytes.length || expected.some((b, i) => b !== state.bytes[i])) return false;
    state.bytes = data.slice();
    return true;
  },
  writeFileNew: async (_path: string, data: Uint8Array) => { state.bytes = data.slice(); },
  saveDialog: async () => state.pick ? state.pick() : null,
  hwpBackupDir: async (key: string) => { state.dirs.push(key); return `C:\\backups\\${key}`; },
  canonicalPath: async (path: string) => state.canon[path] ?? path,
  openWithDefaultApp: async (path: string) => { state.shown.push(path); },
  openExternal: async (url: string) => { state.opened.push(url); },
  alert: async (message: string) => { state.alerts.push(message); },
  copyText: async () => {},
  setWindowTitle: async (title: string) => { state.titles.push(title); },
  confirmDiscard: async (text: string, label?: string) => { state.asked.push([text, label]); return state.decide ? state.decide() : state.answer; },
  confirmDanger: async (text: string, label?: string) => { state.dangers.push([text, label]); return false; },
  onCloseRequested: async (allow: () => Promise<boolean>) => { state.close = allow; },
} }));
vi.mock("@rhwp/core/rhwp_bg.wasm?url", () => ({ default: "/assets/rhwp_bg-T.wasm" }));

/** Stands in for the studio: the frame, the request port and the host the app extension leaves. */
const studio = vi.hoisted(() => {
  class FakeHost {
    dirty = false;
    /** The studio's autosave draft of the open document. */
    draftId: string | null = null;
    readonly listeners = new Set<(dirty: boolean) => void>();
    current: unknown = null;
    isDirty() { return this.dirty; }
    currentDraftId() { return this.draftId; }
    onDirtyChanged(l: (dirty: boolean) => void) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }
    setThemeMode() {}
    setHostHandler(h: unknown) { this.current = h; }
    handler() { return this.current; }
    /** What the studio does when the document changes or is saved. */
    set(dirty: boolean) { this.dirty = dirty; for (const l of [...this.listeners]) l(dirty); }
    /** A one-page document with nothing lost. */
    exportWithReport(format: "hwp" | "hwpx") {
      return { bytes: new Uint8Array([1, 2, 3]), contentLoss: { schemaVersion: 1, count: 0, losses: [], outputFormat: format } };
    }
    pageCount() { return 1; }
  }
  const loaded = (method: string): Promise<unknown> => Promise.resolve(method === "loadFile" ? { pageCount: 1 } : true);
  return {
    FakeHost,
    loaded,
    log: [] as string[],
    hosts: [] as FakeHost[],
    fail: null as null | "timeout" | "load",
    answer: loaded,
    calls: [] as { method: string; params: unknown; transfer: Transferable[] | undefined }[],
    wasmUrl: "",
    disposed: 0,
    /** The draft id the next studio gives its document. */
    draft: null as string | null,
  };
});
/** The studio's drafts as the app's store sees them: rows to read and the deletes asked for. */
const drafts = vi.hoisted(() => ({ rows: {} as Record<string, unknown>, deleted: [] as string[] }));
vi.mock("../src/office/hwp/edit/recovery", async importOriginal => ({
  ...await importOriginal<typeof import("../src/office/hwp/edit/recovery")>(),
  idbDraftStore: () => ({
    get: async (id: string) => drafts.rows[id] ?? null,
    delete: async (id: string) => { drafts.deleted.push(id); delete drafts.rows[id]; },
  }),
}));
vi.mock("../src/office/hwp/edit/studio-host", async importOriginal => {
  const real = await importOriginal<typeof import("../src/office/hwp/edit/studio-host")>();
  return {
    ...real,
    seedStudioTheme: (_storage: Storage, mode: string) => { studio.log.push(`seed:${mode}`); },
    watchTheme: () => { studio.log.push("watchTheme"); return () => { studio.log.push("unwatchTheme"); }; },
    connectStudio: async (container: HTMLElement, o: { wasmUrl: string; handler: unknown }) => {
      studio.log.push("connect");
      studio.wasmUrl = o.wasmUrl;
      const frame = document.createElement("iframe");
      frame.setAttribute("srcdoc", ""); // an empty page: happy-dom loads no URL into a frame
      container.append(frame);
      // Unlike the real client the frame stays: taking the edit area out is the caller's job.
      if (studio.fail === "timeout") throw new real.StudioConnectError("timeout", "no answer in 10000 ms");
      if (studio.fail === "load") throw new real.StudioConnectError("load", "the studio page failed to load");
      const host = new studio.FakeHost();
      host.draftId = studio.draft;
      studio.hosts.push(host);
      host.setHostHandler(o.handler);
      const rpc = {
        call(method: string, params?: unknown, transfer?: Transferable[]) {
          studio.log.push(method);
          studio.calls.push({ method, params, transfer });
          return studio.answer(method);
        },
      };
      return { frame, rpc, host, dispose: () => { studio.disposed++; host.setHostHandler(null); frame.remove(); } };
    },
  };
});

import { OPEN_EVENT } from "../src/open-route";
import { backupKey } from "../src/office/hwp/edit/backup";
import { EDIT_MAX_BYTES, ENTRY_TIMEOUT_MS, enterEdit, REREAD_TIMEOUT_MS, verifyTimeoutMs } from "../src/office/hwp/edit/edit-mode";
import { sha256Hex } from "../src/office/hwp/edit/hash";
import { BEAT_MS, type FoundDraft, recordDraft } from "../src/office/hwp/edit/recovery";
import { RpcError, StudioConnectError } from "../src/office/hwp/edit/studio-host";
import { ENGINE_TIMEOUT } from "../src/office/hwp/open-worker";
import viewer from "../src/office/hwp/viewer";
import { approveUpdateUnload, lockUpdateInput, updateDirty } from "../src/update/guard";
import {
  CONFLICT_EDIT_MODE, DISCARD, DISCARD_CLOSE, HWP_BACKUP_FAILED, HWP_EDIT_FAILED, HWP_HWP3_SAVE_AS,
  HWP_RECOVERED_CHANGED_SAVE_AS, HWP_RECOVERED_HWP_SAVE_AS, HWP_SAVE_ANYWAY, HWP_SAVING, HWP_STUDIO_LOAD, HWP_STUDIO_TIMEOUT, HWP_UNVERIFIED, HWP_VERIFY_FAILED,
  SAVED,
} from "../src/ui/strings";

const SAMPLE = new Uint8Array(readFileSync(resolve(__dirname, "fixtures/hwp/sample.hwpx")));
const A4 = { width: 793.7, height: 1122.5 };

class FakeWorker {
  static all: FakeWorker[] = [];
  static reply: FromWorker = { type: "opened", format: "hwpx", pages: [A4] };
  /** Workers started while set never answer `open`, like an engine that hangs. */
  static silent = false;
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  sent: ToWorker[] = [];
  terminated = false;
  readonly silent = FakeWorker.silent;
  constructor() { FakeWorker.all.push(this); }
  postMessage(message: ToWorker) {
    this.sent.push(message);
    if (message.type === "open" && !this.silent) queueMicrotask(() => this.onmessage?.({ data: FakeWorker.reply } as MessageEvent<FromWorker>));
  }
  terminate() { this.terminated = true; }
  /** The document this worker was asked to open. */
  get document() {
    const open = this.sent.find(m => m.type === "open");
    return open?.type === "open" ? new Uint8Array(open.bytes) : null;
  }
}
vi.stubGlobal("Worker", FakeWorker);

const settle = () => new Promise<void>(r => setTimeout(r, 0));
const host = () => studio.hosts[studio.hosts.length - 1];
const handler = () => host().current as VaHostHandler;

async function open(file = "sample.hwpx", bytes = SAMPLE) {
  state.bytes = bytes;
  const el = document.createElement("div"); el.id = "app"; document.body.append(el);
  await viewer.mount(el, `C:\\docs\\${file}`);
  const button = el.querySelector<HTMLButtonElement>(".va-viewer-controls button")!;
  const bar = el.querySelector<HTMLElement>("header")!;
  return { el, button, bar };
}

/** Clicks 편집 and waits until the document is in the studio. */
async function edit(file = "sample.hwpx", bytes = SAMPLE) {
  const opened = await open(file, bytes);
  opened.button.click();
  await vi.waitFor(() => { expect(state.titles).toContain(file); });
  await settle();
  return { ...opened, frame: opened.el.querySelector("iframe")! };
}

beforeEach(() => {
  Object.assign(state, {
    size: -1, alerts: [], titles: [], asked: [], answer: true, decide: null, opened: [], close: null,
    backups: [], hold: null, pick: null, dirs: [], shown: [], notices: [], readFails: false,
    dangers: [], readHangs: false, reads: 0, canon: {},
  });
  Object.assign(studio, { log: [], hosts: [], fail: null, answer: studio.loaded, calls: [], wasmUrl: "", disposed: 0, draft: null });
  Object.assign(drafts, { rows: {}, deleted: [] });
  FakeWorker.all = [];
  FakeWorker.reply = { type: "opened", format: "hwpx", pages: [A4] };
  FakeWorker.silent = false;
  localStorage.clear();
  document.body.replaceChildren();
});
afterEach(() => {
  vi.useRealTimers();
  lockUpdateInput(false);
  approveUpdateUnload(false);
  // Sessions a test left open are clean again, so their window guards stay quiet in later tests.
  for (const h of studio.hosts) h.set(false);
});

test("the edit button sits where the document bar keeps its toggle", async () => {
  const { button } = await open();
  expect(button.textContent).toBe("편집");
  expect(button.title).toBe("편집 모드");
  expect(button.className).toBe("va-btn");
  expect(button.disabled).toBe(false);
});

test("documents the viewer refuses get no edit button", async () => {
  const el = document.createElement("div"); document.body.append(el);
  state.bytes = SAMPLE;
  for (const reply of [
    { type: "failed", code: "password", detail: "" },
    { type: "failed", code: "drm", detail: "" },
    { type: "failed", code: "corrupt", detail: "" },
  ] as FromWorker[]) {
    FakeWorker.reply = reply;
    await expect(viewer.mount(el, "C:\\docs\\locked.hwpx")).rejects.toThrow();
    expect(el.querySelector("button")).toBeNull();
  }
  state.size = EDIT_MAX_BYTES + 1;
  await expect(viewer.mount(el, "C:\\docs\\big.hwpx")).rejects.toThrow();
  expect(el.querySelector("button")).toBeNull();
});

test("edit mode refuses a document over its limit before it makes a frame", async () => {
  const root = document.createElement("div"); document.body.append(root);
  const bytes = { byteLength: EDIT_MAX_BYTES + 1 } as Uint8Array;
  await expect(enterEdit(root, { path: "C:\\big.hwpx", name: "big.hwpx", bytes, format: "hwpx", onExit() {} })).rejects.toThrow();
  expect(studio.log).toEqual([]);
  expect(root.children).toHaveLength(0);
});

test("entering edit mode hands the studio a copy of the document and hides the document bar", async () => {
  const { el, bar, frame } = await edit();
  expect(studio.log).toEqual(["seed:system", "connect", "ready", "loadFile", "watchTheme"]);
  expect(studio.wasmUrl).toBe("/assets/rhwp_bg-T.wasm");
  const load = studio.calls.find(c => c.method === "loadFile")!;
  const params = load.params as { data: Uint8Array };
  expect(params).toEqual({ data: params.data, fileName: "sample.hwpx", skipUnsavedGuard: true, suppressDialogs: true });
  expect(params.data).toBeInstanceOf(Uint8Array);
  expect(params.data).toEqual(SAMPLE);
  expect(load.transfer).toEqual([params.data.buffer]);
  expect(bar.hidden).toBe(true);
  expect(el.querySelector(".hwp-pages")).toBeNull();
  expect(FakeWorker.all[0].terminated).toBe(true);
  expect(frame.isConnected).toBe(true);
  expect(el.contains(frame)).toBe(true);
  expect(state.titles.at(-1)).toBe("sample.hwpx");
});

test.each([
  ["timeout", HWP_STUDIO_TIMEOUT, "no answer in 10000 ms"],
  ["load", HWP_STUDIO_LOAD, "the studio page failed to load"],
] as const)(
  "a studio that fails to connect (%s) gives the read view back with the same bytes, and says why in Korean",
  async (reason, message, detail) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    studio.fail = reason;
    const { el, button, bar } = await open();
    button.click();
    await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
    expect(state.alerts).toEqual([`${HWP_EDIT_FAILED} ${message}`]);
    // The English detail is for the console only.
    expect(state.alerts[0]).not.toContain(detail);
    expect(state.alerts[0]).not.toMatch(/[A-Za-z]/);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(detail));
    expect(el.querySelector("iframe")).toBeNull();
    expect(el.querySelector(".hwp-edit")).toBeNull();
    expect(FakeWorker.all).toHaveLength(2);
    expect(FakeWorker.all[1].document).toEqual(SAMPLE);
    expect(bar.hidden).toBe(false);
    warn.mockRestore();
  },
);

test("a studio that never opens the document is given up on, like one that never connects", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  studio.answer = () => new Promise(() => {});
  const root = document.createElement("div"); document.body.append(root);
  const exits: unknown[] = [];
  const failed = enterEdit(root, { path: "C:\\a.hwpx", name: "a.hwpx", bytes: SAMPLE, format: "hwpx", onExit: next => exits.push(next) })
    .then(() => null, (e: unknown) => e);
  await vi.advanceTimersByTimeAsync(0);
  handler().run("finish"); // not loaded yet: nothing to finish
  await vi.advanceTimersByTimeAsync(ENTRY_TIMEOUT_MS);
  const error = await failed;
  expect(error).toBeInstanceOf(StudioConnectError);
  expect((error as StudioConnectError).reason).toBe("timeout");
  expect(studio.disposed).toBe(1);
  expect(root.querySelector("iframe")).toBeNull();
  expect(exits).toEqual([]);
});

test("the window title marks unsaved changes", async () => {
  await edit();
  host().set(true);
  expect(state.titles.at(-1)).toBe("● sample.hwpx");
  host().set(false);
  expect(state.titles.at(-1)).toBe("sample.hwpx");
});

test("an update locks the editor with the rest of the window and sees its changes", async () => {
  const { frame } = await edit();
  expect(updateDirty()).toBe(false);
  host().set(true);
  expect(updateDirty()).toBe(true);
  lockUpdateInput(true);
  expect(frame.closest("[inert]")).not.toBeNull();
});

test("closing with unsaved changes asks first, and takes the editor out before the window goes", async () => {
  const { frame } = await edit();
  expect(state.close).not.toBeNull();
  host().set(true);
  state.answer = false;
  expect(await state.close!()).toBe(false);
  expect(state.asked).toEqual([[DISCARD_CLOSE, "닫기"]]);
  expect(frame.isConnected).toBe(true);
  state.answer = true;
  expect(await state.close!()).toBe(true);
  expect(frame.isConnected).toBe(false);
  expect(studio.disposed).toBe(1);
});

test("closing a clean editor asks nothing", async () => {
  const { frame } = await edit();
  expect(await state.close!()).toBe(true);
  expect(state.asked).toEqual([]);
  expect(frame.isConnected).toBe(false);
});

test("leaving the page with unsaved changes is held unless an update approved it", async () => {
  await edit();
  const leave = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(leave()).toBe(false);
  host().set(true);
  expect(leave()).toBe(true);
  approveUpdateUnload(true);
  expect(leave()).toBe(false);
});

test("an HWP 3 document says it can only be saved under another name", async () => {
  const old = new Uint8Array(64); old.set(new TextEncoder().encode("HWP Document File"));
  FakeWorker.reply = { type: "opened", format: "hwp", pages: [A4] };
  const { el } = await edit("old.hwp", old);
  const banner = el.querySelector<HTMLElement>(".hwp-edit .va-banner")!;
  expect(banner.dataset.kind).toBe("warning");
  expect(banner.textContent).toBe(HWP_HWP3_SAVE_AS);
  expect(banner.hidden).toBe(false);
});

test("an HWPX document has no banner", async () => {
  const { el } = await edit();
  expect(el.querySelector(".hwp-edit .va-banner")).toBeNull();
});

test("links the studio hands over open outside only when they are web or mail links", async () => {
  await edit();
  handler().openExternal("https://a.example/");
  handler().openExternal("javascript:alert(1)");
  await settle();
  expect(state.opened).toEqual(["https://a.example/"]);
});

test("app keys the studio hands over reach the app window's own shortcuts while the document is open", async () => {
  await edit();
  const seen: KeyboardEvent[] = [];
  const listen = (e: Event) => { seen.push(e as KeyboardEvent); };
  window.addEventListener("keydown", listen, true);
  try {
    const studioHandler = handler();
    studioHandler.appKey({ code: "KeyO", key: "O", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({
      type: "keydown", code: "KeyO", key: "O", ctrlKey: true, shiftKey: true, altKey: false, metaKey: false,
      bubbles: true, cancelable: true,
    });
    studioHandler.run("finish");
    await settle();
    studioHandler.appKey({ code: "F11", key: "F11", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false });
    expect(seen).toHaveLength(1);
  } finally {
    window.removeEventListener("keydown", listen, true);
  }
});

/** A promise the test settles. */
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(r => { resolve = r; });
  return { promise, resolve };
}
const inert = (frame: Element) => frame.closest("[inert]") !== null;

test("the editor takes no input while a save runs, and has the focus back after it", async () => {
  const { frame } = await edit();
  const focus = vi.spyOn(frame, "focus");
  const hold = deferred();
  state.hold = hold.promise;
  host().set(true);
  handler().run("save");
  await vi.waitFor(() => { expect(state.backups).toHaveLength(1); });
  const [key, name] = state.backups[0];
  expect(key).toBe(await backupKey("C:\\docs\\sample.hwpx"));
  expect(name).toMatch(/^sample\.\d{8}-\d{6}\.hwpx$/);
  expect(inert(frame)).toBe(true);
  expect(focus).not.toHaveBeenCalled();

  hold.resolve();
  await vi.waitFor(() => { expect(inert(frame)).toBe(false); });
  expect(focus).toHaveBeenCalled();
  expect(state.bytes).toEqual(new Uint8Array([1, 2, 3]));
  expect(studio.calls.at(-1)).toMatchObject({ method: "notifySaved", params: { fileName: "sample.hwpx" } });
  expect(state.alerts).toEqual([]);
});

test("the editor takes input again after a save that fails, throws or is cancelled", async () => {
  const { frame } = await edit();
  host().set(true);

  // Fails: the backup cannot be made, so nothing is written.
  const full = Promise.reject(new Error("disk full"));
  full.catch(() => {});
  state.hold = full;
  handler().run("save");
  expect(inert(frame)).toBe(true);
  await vi.waitFor(() => { expect(state.alerts).toEqual([`${HWP_BACKUP_FAILED} disk full`]); });
  await settle();
  expect(inert(frame)).toBe(false);
  expect(state.bytes).toEqual(SAMPLE);

  // Throws: the save dialog itself fails.
  state.pick = async () => { throw new Error("the dialog did not open"); };
  handler().run("save-as");
  expect(inert(frame)).toBe(true);
  await vi.waitFor(() => { expect(state.alerts.at(-1)).toBe("the dialog did not open"); });
  await settle();
  expect(inert(frame)).toBe(false);

  // Cancelled in the save dialog.
  state.pick = null;
  handler().run("save-as");
  expect(inert(frame)).toBe(true);
  await settle();
  expect(inert(frame)).toBe(false);
});

test.each([[0, 60_000], [1, 61_000], [1024 * 1024, 61_000], [1024 * 1024 + 1, 62_000], [100 * 1024 * 1024, 160_000]])(
  "verifyTimeoutMs(%i) is %i", (n, ms) => { expect(verifyTimeoutMs(n)).toBe(ms); });

test("a save whose check never answers ends unverified after its time, and the next save can run (I1)", async () => {
  const { frame } = await edit();
  host().set(true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  FakeWorker.silent = true;
  handler().run("save");
  await vi.advanceTimersByTimeAsync(0);
  const check = FakeWorker.all.at(-1)!;
  expect(check.document).toEqual(new Uint8Array([1, 2, 3]));
  expect(check.terminated).toBe(false);
  expect(inert(frame)).toBe(true);
  expect(handler().disabledReason("save")).toBe(HWP_SAVING);

  const timeout = verifyTimeoutMs(check.document!.byteLength);
  await vi.advanceTimersByTimeAsync(timeout);
  expect(check.terminated).toBe(true);
  await vi.waitFor(() => { expect(inert(frame)).toBe(false); });
  expect(handler().disabledReason("save")).toBeNull();
  expect(state.alerts).toEqual([`${HWP_VERIFY_FAILED} ${ENGINE_TIMEOUT(timeout)}`]);
  expect(state.backups).toEqual([]);
  expect(state.bytes).toEqual(SAMPLE);

  FakeWorker.silent = false;
  handler().run("save");
  await vi.waitFor(() => { expect(state.bytes).toEqual(new Uint8Array([1, 2, 3])); });
  await vi.waitFor(() => { expect(inert(frame)).toBe(false); });
  expect(state.alerts).toHaveLength(1);
});

test("a file saved and checked stays saved when the studio cannot be told, and the alert is in Korean", async () => {
  await edit();
  host().set(true);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  studio.answer = method => method === "notifySaved"
    ? Promise.reject(new RpcError("TIMEOUT", "no answer to notifySaved in 60000 ms"))
    : studio.loaded(method);
  handler().run("save");
  await vi.waitFor(() => { expect(state.alerts).toEqual([HWP_STUDIO_TIMEOUT]); });
  expect(state.bytes).toEqual(new Uint8Array([1, 2, 3]));
  expect(document.querySelector(".va-toast")?.textContent).toBe(SAVED);
  // The studio still counts its changes as unsaved.
  expect(state.titles.at(-1)).toBe("● sample.hwpx");
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("no answer to notifySaved"));
  warn.mockRestore();
});

test("a save over a file changed on disk is refused, and 편집 끝내기 shows the file as it is now (M1)", async () => {
  const { el } = await edit();
  host().set(true);
  // Another valid HWP document: the read view takes whatever is on disk when it is one.
  const changed = new Uint8Array(readFileSync(resolve(__dirname, "fixtures/hwp/sample.hwp")));
  state.bytes = changed;
  handler().run("save");
  await vi.waitFor(() => { expect(state.notices).toEqual([[CONFLICT_EDIT_MODE, "warning"]]); });
  await vi.waitFor(() => { expect(handler().disabledReason("finish")).toBeNull(); });
  expect(state.bytes).toEqual(changed);
  expect(state.alerts).toEqual([]);

  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(state.asked).toEqual([[DISCARD, undefined]]);
  expect(FakeWorker.all.at(-1)!.document).toEqual(changed);
});

test("after a conflict, 편집 끝내기 falls back to the bytes it had when the file cannot be read (M1)", async () => {
  const { el } = await edit();
  host().set(true);
  state.bytes = new Uint8Array([7, 7, 7]);
  handler().run("save");
  await vi.waitFor(() => { expect(state.notices).toEqual([[CONFLICT_EDIT_MODE, "warning"]]); });
  await vi.waitFor(() => { expect(handler().disabledReason("finish")).toBeNull(); });

  state.readFails = true;
  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(FakeWorker.all.at(-1)!.document).toEqual(SAMPLE);
  expect(state.alerts).toEqual([]);
});

/** A save that finds the file changed on disk, leaving the window with `state.bytes` set to `onDisk`. */
async function conflictWith(onDisk: Uint8Array) {
  const opened = await edit();
  host().set(true);
  state.bytes = onDisk;
  handler().run("save");
  await vi.waitFor(() => { expect(state.notices).toEqual([[CONFLICT_EDIT_MODE, "warning"]]); });
  await vi.waitFor(() => { expect(handler().disabledReason("finish")).toBeNull(); });
  return opened;
}

test("after a conflict, 편집 끝내기 keeps its bytes when the file on disk is no longer an HWP document", async () => {
  const { el } = await conflictWith(new Uint8Array([7, 7, 7]));
  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(FakeWorker.all.at(-1)!.document).toEqual(SAMPLE);
  expect(state.alerts).toEqual([]);
});

test("after a conflict, 편집 끝내기 keeps its bytes when the file on disk is over 100 MiB", async () => {
  const { el } = await conflictWith(new Uint8Array(readFileSync(resolve(__dirname, "fixtures/hwp/sample.hwp"))));
  state.size = EDIT_MAX_BYTES + 1;
  const reads = state.reads;
  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(FakeWorker.all.at(-1)!.document).toEqual(SAMPLE);
  expect(state.reads).toBe(reads);
  expect(state.alerts).toEqual([]);
});

test("after a conflict, 편집 끝내기 keeps its bytes when reading the file takes over 30 s", async () => {
  const { el } = await conflictWith(new Uint8Array(readFileSync(resolve(__dirname, "fixtures/hwp/sample.hwp"))));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  state.readHangs = true;
  handler().run("finish");
  await vi.advanceTimersByTimeAsync(REREAD_TIMEOUT_MS);
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(FakeWorker.all.at(-1)!.document).toEqual(SAMPLE);
  expect(state.alerts).toEqual([]);
});

test("a confirmation to keep an unverified copy names why it could not be checked", async () => {
  await edit();
  host().set(true);
  FakeWorker.reply = { type: "failed", code: "corrupt", detail: "" };
  state.pick = async () => "C:\\docs\\copy.hwpx";
  handler().run("save-as");
  await vi.waitFor(() => { expect(state.dangers).toHaveLength(1); });
  const [text, label] = state.dangers[0];
  expect(label).toBe(HWP_SAVE_ANYWAY);
  expect(text.startsWith(`${HWP_UNVERIFIED}\n${HWP_VERIFY_FAILED} `)).toBe(true);
  expect(text.endsWith("\nC:\\docs\\copy.hwpx")).toBe(true);
  expect(text.split("\n")).toHaveLength(3);
});

test("편집 끝내기 without a conflict hands back the bytes it has, without reading the disk again", async () => {
  const { el } = await edit();
  // Changed on disk, but no save found out: the read view gets what the window had.
  state.bytes = new Uint8Array([7, 7, 7]);
  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(FakeWorker.all.at(-1)!.document).toEqual(SAMPLE);
});

test("while a save runs, 저장, 다른 이름으로 저장 and 편집 끝내기 wait for it", async () => {
  const { frame } = await edit();
  const all = ["save", "save-as", "finish", "open", "open-backups"] as const;
  expect(all.map(c => handler().disabledReason(c))).toEqual([null, null, null, null, null]);
  const hold = deferred();
  state.hold = hold.promise;
  host().set(true);
  handler().run("save");
  await vi.waitFor(() => { expect(state.backups).toHaveLength(1); });
  expect(all.map(c => handler().disabledReason(c))).toEqual([HWP_SAVING, HWP_SAVING, HWP_SAVING, null, null]);

  let picked = 0;
  state.pick = async () => { picked++; return null; };
  handler().run("save");
  handler().run("save-as");
  handler().run("finish");
  await settle();
  expect(state.backups).toHaveLength(1);
  expect(picked).toBe(0);
  expect(state.asked).toEqual([]);
  expect(frame.isConnected).toBe(true);

  hold.resolve();
  await vi.waitFor(() => { expect(handler().disabledReason("save")).toBeNull(); });
  expect(all.map(c => handler().disabledReason(c))).toEqual([null, null, null, null, null]);
});

test("열기 goes to the app's open dialog", async () => {
  await edit();
  const seen: string[] = [];
  const listener = (e: Event) => { seen.push(e.type); };
  window.addEventListener(OPEN_EVENT, listener);
  try {
    handler().run("open");
  } finally {
    window.removeEventListener(OPEN_EVENT, listener);
  }
  expect(seen).toEqual([OPEN_EVENT]);
});

test("백업 폴더 열기 shows the folder of this document's backups", async () => {
  await edit();
  handler().run("open-backups");
  const key = await backupKey("C:\\docs\\sample.hwpx");
  await vi.waitFor(() => { expect(state.shown).toEqual([`C:\\backups\\${key}`]); });
  expect(state.dirs).toEqual([key]);
});

test("편집 끝내기 goes back to the read view; unsaved changes are discarded only when confirmed", async () => {
  const { el, bar, frame } = await edit();
  handler().run("save"); // nothing changed, so nothing is saved and the editor stays
  await settle();
  expect(frame.isConnected).toBe(true);

  host().set(true);
  state.answer = false;
  handler().run("finish");
  await settle();
  expect(state.asked).toEqual([[DISCARD, undefined]]);
  expect(frame.isConnected).toBe(true);

  state.answer = true;
  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(frame.isConnected).toBe(false);
  expect(el.querySelector(".hwp-edit")).toBeNull();
  expect(bar.hidden).toBe(false);
  expect(state.titles.at(-1)).toBe("sample.hwpx");
  expect(FakeWorker.all.at(-1)!.document).toEqual(SAMPLE);
  expect(updateDirty()).toBe(false);
});

test("편집 끝내기 lets go of the theme watch, the dirty listener and the studio's handler", async () => {
  const { el } = await edit();
  const studioHost = host();
  expect(studioHost.listeners.size).toBe(1);
  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(studio.log).toEqual(["seed:system", "connect", "ready", "loadFile", "watchTheme", "unwatchTheme"]);
  expect(studioHost.listeners.size).toBe(0);
  expect(studioHost.current).toBeNull();
  expect(studio.disposed).toBe(1);
  const titles = state.titles.length;
  studioHost.set(true); // a studio that still talks after it was taken out changes nothing
  expect(state.titles).toHaveLength(titles);
  expect(updateDirty()).toBe(false);
});

test("a second 편집 끝내기 while the question is open asks nothing more and goes back once", async () => {
  const { el } = await edit();
  host().set(true);
  let answer!: (discard: boolean) => void;
  state.decide = () => new Promise<boolean>(resolve => { answer = resolve; });
  handler().run("finish");
  handler().run("finish");
  await settle();
  expect(state.asked).toEqual([[DISCARD, undefined]]);
  answer(true);
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  await settle();
  expect(el.querySelectorAll(".hwp-pages")).toHaveLength(1);
  expect(FakeWorker.all).toHaveLength(2);
  expect(studio.disposed).toBe(1);
});

test("leave() shares the question in progress, and asks again after a no", async () => {
  const root = document.createElement("div"); document.body.append(root);
  const exits: unknown[] = [];
  const session = await enterEdit(root, { path: "C:\\a.hwpx", name: "a.hwpx", bytes: SAMPLE, format: "hwpx", onExit: next => exits.push(next) });
  host().set(true);
  let answer!: (discard: boolean) => void;
  state.decide = () => new Promise<boolean>(resolve => { answer = resolve; });
  const first = session.leave();
  expect(session.leave()).toBe(first);
  await settle();
  expect(state.asked).toHaveLength(1);
  answer(false);
  expect(await first).toBe(false);
  expect(session.dirty).toBe(true);

  const again = session.leave();
  expect(again).not.toBe(first);
  await settle();
  expect(state.asked).toHaveLength(2);
  answer(true);
  expect(await again).toBe(true);
  expect(exits).toEqual([{ path: "C:\\a.hwpx", name: "a.hwpx", bytes: SAMPLE, format: "hwpx" }]);
  expect(await session.leave()).toBe(true);
  expect(state.asked).toHaveLength(2);
});

test("a question on 편집 끝내기 that fails is reported, and the editor stays", async () => {
  const { el, frame } = await edit();
  host().set(true);
  state.decide = () => Promise.reject(new Error("the dialog did not open"));
  handler().run("finish");
  await vi.waitFor(() => { expect(state.alerts).toEqual(["the dialog did not open"]); });
  expect(frame.isConnected).toBe(true);
  expect(el.querySelector(".hwp-pages")).toBeNull();

  state.decide = null;
  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(frame.isConnected).toBe(false);
});

test("an exit that fails after the editor is taken out is reported", async () => {
  const root = document.createElement("div"); document.body.append(root);
  await enterEdit(root, { path: "C:\\a.hwpx", name: "a.hwpx", bytes: SAMPLE, format: "hwpx", onExit() { throw new Error("no read view"); } });
  handler().run("finish");
  await vi.waitFor(() => { expect(state.alerts).toEqual(["no read view"]); });
  expect(studio.disposed).toBe(1);
  expect(root.querySelector(".hwp-edit")).toBeNull();
});

test("편집 opens again after 편집 끝내기, and the window guards follow the new editor", async () => {
  const { el, button, bar } = await edit();
  const first = host();
  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  expect(FakeWorker.all).toHaveLength(2);

  button.click();
  await vi.waitFor(() => { expect(studio.log.filter(m => m === "watchTheme")).toHaveLength(2); });
  await settle();
  const second = host();
  expect(second).not.toBe(first);
  expect(second.current).not.toBeNull();
  expect(FakeWorker.all).toHaveLength(2); // the editor starts no engine worker of its own
  expect(FakeWorker.all[1].terminated).toBe(true);
  expect(el.querySelectorAll("iframe")).toHaveLength(1);
  expect(el.querySelectorAll(".hwp-edit")).toHaveLength(1);
  expect(el.querySelector(".hwp-scroll")).toBeNull();
  expect(bar.hidden).toBe(true);
  const loads = studio.calls.filter(c => c.method === "loadFile");
  expect(loads).toHaveLength(2);
  expect((loads[1].params as { data: Uint8Array }).data).toEqual(SAMPLE);

  first.set(true); // the first studio is gone: its changes reach nothing
  expect(updateDirty()).toBe(false);
  expect(state.titles.at(-1)).toBe("sample.hwpx");
  second.set(true);
  expect(updateDirty()).toBe(true);
  expect(state.titles.at(-1)).toBe("● sample.hwpx");
  state.answer = false;
  expect(await state.close!()).toBe(false);
  expect(state.asked).toEqual([[DISCARD_CLOSE, "닫기"]]);
  state.answer = true;
  expect(await state.close!()).toBe(true);
  expect(studio.disposed).toBe(2);
  expect(el.querySelector("iframe")).toBeNull();
});

const ENTRY = "va.hwp.drafts.v1:";
const entry = (id: string) => {
  const raw = localStorage.getItem(ENTRY + id);
  return raw === null ? null : JSON.parse(raw) as Record<string, unknown>;
};
/** Another window's draft of the same file, as that window recorded it. */
const otherWindow = () => {
  recordDraft(localStorage, { draftId: "d2", path: "C:\\docs\\sample.hwpx", sha256: "x", format: "hwpx", time: Date.now() });
  drafts.rows.d2 = { id: "d2" };
};
/** Edits sample.hwpx in a studio whose draft is d1, and waits until the session has recorded it. */
async function editWithDraft() {
  studio.draft = "d1";
  const opened = await edit();
  await vi.waitFor(() => { expect(entry("d1")).not.toBeNull(); });
  return opened;
}

test("the session records its studio's draft under the file, and beats for it", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  await editWithDraft();
  expect(entry("d1")).toEqual({ draftId: "d1", path: "C:\\docs\\sample.hwpx", sha256: await sha256Hex(SAMPLE), format: "hwpx", time: expect.any(Number) });
  localStorage.removeItem("va.hwp.beat.v1:d1");
  vi.advanceTimersByTime(BEAT_MS);
  expect(localStorage.getItem("va.hwp.beat.v1:d1")).not.toBeNull();
  // A draft the studio has not made yet is not recorded.
  studio.draft = null;
  await edit("other.hwpx");
  await settle();
  const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!);
  expect(keys.filter(k => k.startsWith(ENTRY))).toEqual([`${ENTRY}d1`]);
});

test("backups and drafts are keyed by the real path whatever case the window opened it with", async () => {
  state.canon["C:\\docs\\sample.hwpx"] = "C:\\Docs\\Sample.hwpx";
  await editWithDraft();
  const real = "C:\\Docs\\Sample.hwpx";
  await vi.waitFor(() => { expect(entry("d1")?.path).toBe(real); });
  host().set(true);
  handler().run("save");
  await vi.waitFor(() => { expect(state.backups).toHaveLength(1); });
  expect(state.backups[0][0]).toBe(await backupKey(real));
  expect(state.backups[0][0]).not.toBe(await backupKey("C:\\docs\\sample.hwpx"));
  // The file is still written and named as the window opened it.
  await vi.waitFor(() => { expect(state.bytes).toEqual(new Uint8Array([1, 2, 3])); });
  expect(state.titles).toContain("sample.hwpx");
  handler().run("open-backups");
  const realKey = await backupKey(real);
  await vi.waitFor(() => { expect(state.dirs).toEqual([realKey]); });
});

test("edit mode holds a lock on each draft it records and lets go when it ends", async () => {
  const held = new Map<string, () => void>();
  const locks = {
    request: async (name: string, _o: unknown, cb: (lock: unknown) => unknown) => {
      if (held.has(name)) return cb(null);
      const pending = cb({ name }) as Promise<void>;
      held.set(name, () => {});
      return pending.then(() => { held.delete(name); });
    },
    query: async () => ({ held: [...held.keys()].map(name => ({ name })), pending: [] }),
  };
  Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
  try {
    const { el } = await editWithDraft();
    await vi.waitFor(() => { expect([...held.keys()]).toEqual(["va.hwp.edit.v1:d1"]); });
    handler().run("finish");
    await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
    await vi.waitFor(() => { expect([...held.keys()]).toEqual([]); });
  } finally {
    Reflect.deleteProperty(navigator, "locks");
  }
});

test("a save deletes only this session's draft, and the next beat records it again over the saved file", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  otherWindow();
  await editWithDraft();
  host().set(true);
  handler().run("save");
  await vi.waitFor(() => { expect(drafts.deleted).toEqual(["d1"]); });
  expect(state.bytes).toEqual(new Uint8Array([1, 2, 3]));
  expect(entry("d1")).toBeNull();
  expect(entry("d2")).not.toBeNull();
  expect(drafts.rows.d2).toBeDefined();

  vi.advanceTimersByTime(BEAT_MS);
  const saved = await sha256Hex(new Uint8Array([1, 2, 3]));
  await vi.waitFor(() => { expect(entry("d1")?.sha256).toBe(saved); });
  expect(localStorage.getItem("va.hwp.beat.v1:d1")).not.toBeNull();
});

test("편집 끝내기 that discards deletes only this session's draft", async () => {
  otherWindow();
  const { el } = await editWithDraft();
  host().set(true);
  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  await vi.waitFor(() => { expect(drafts.deleted).toEqual(["d1"]); });
  expect(entry("d1")).toBeNull();
  expect(localStorage.getItem("va.hwp.beat.v1:d1")).toBeNull();
  expect(entry("d2")).not.toBeNull();
});

test("closing the window with 닫기 deletes this session's draft; staying keeps it", async () => {
  otherWindow();
  await editWithDraft();
  host().set(true);
  state.answer = false;
  expect(await state.close!()).toBe(false);
  expect(drafts.deleted).toEqual([]);
  expect(entry("d1")).not.toBeNull();
  state.answer = true;
  expect(await state.close!()).toBe(true);
  expect(state.asked).toEqual([[DISCARD_CLOSE, "닫기"], [DISCARD_CLOSE, "닫기"]]);
  expect(drafts.deleted).toEqual(["d1"]);
  expect(entry("d1")).toBeNull();
  expect(entry("d2")).not.toBeNull();
});

test("an update restart keeps the draft and its entry for the next start", async () => {
  await editWithDraft();
  host().set(true);
  approveUpdateUnload(true);
  window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  window.dispatchEvent(new Event("unload"));
  expect(await state.close!()).toBe(true);
  await settle();
  expect(state.asked).toEqual([]);
  expect(drafts.deleted).toEqual([]);
  expect(entry("d1")).not.toBeNull();
});

/** A draft of `path` the studio kept: three bytes no file has. */
function found(path: string, format: "hwp" | "hwpx", changed = false): FoundDraft {
  return {
    entry: { draftId: "d0", path, sha256: "s", format, time: Date.now() - 60_000 },
    record: { id: "d0", fileName: "a", sourceFormat: "hwp", savedAt: Date.now() - 30_000, byteLength: 3, data: new Uint8Array([7, 8, 9]).buffer },
    changed,
  };
}

test("a recovered draft opens in the studio and counts as unsaved until it is saved", async () => {
  const root = document.createElement("div"); document.body.append(root);
  state.bytes = SAMPLE;
  recordDraft(localStorage, found("C:\\a.hwp", "hwp").entry);
  drafts.rows.d0 = found("C:\\a.hwp", "hwp").record;
  const session = await enterEdit(root, {
    path: "C:\\a.hwp", name: "a.hwp", bytes: SAMPLE, format: "hwp", recover: found("C:\\a.hwp", "hwp"), onExit() {},
  });
  const load = studio.calls.find(c => c.method === "loadFile")!;
  expect((load.params as { data: Uint8Array; fileName: string }).data).toEqual(new Uint8Array([7, 8, 9]));
  expect((load.params as { fileName: string }).fileName).toBe("a.hwp");
  // The window recovering it beats for it, so no other window offers it.
  expect(localStorage.getItem("va.hwp.beat.v1:d0")).not.toBeNull();
  expect(host().isDirty()).toBe(false);
  expect(session.dirty).toBe(true);
  expect(state.titles.at(-1)).toBe("● a.hwp");

  handler().run("save");
  await vi.waitFor(() => { expect(state.bytes).toEqual(new Uint8Array([1, 2, 3])); });
  await vi.waitFor(() => { expect(drafts.deleted).toEqual(["d0"]); });
  expect(state.alerts).toEqual([]);
  expect(entry("d0")).toBeNull();
  expect(session.dirty).toBe(false);
  session.dispose();
});

test.each([
  ["an HWPX file", "C:\\a.hwpx", "hwpx", false, HWP_RECOVERED_HWP_SAVE_AS],
  ["a file that changed after the draft", "C:\\a.hwp", "hwp", true, HWP_RECOVERED_CHANGED_SAVE_AS],
] as const)("a draft recovered over %s is saved only under another name", async (_what, path, format, changed, why) => {
  const root = document.createElement("div"); document.body.append(root);
  state.bytes = SAMPLE;
  const session = await enterEdit(root, { path, name: "a", bytes: SAMPLE, format, recover: found(path, format, changed), onExit() {} });
  let suggested = "";
  state.pick = async () => { suggested = "asked"; return null; };
  handler().run("save");
  await vi.waitFor(() => { expect(suggested).toBe("asked"); });
  expect(state.alerts).toEqual([why]);
  expect(state.bytes).toEqual(SAMPLE);
  expect(drafts.deleted).toEqual([]);
  session.dispose();
});

test("an HWP 3 document saved under another name is a plain HWP from then on", async () => {
  const old = new Uint8Array(64); old.set(new TextEncoder().encode("HWP Document File"));
  FakeWorker.reply = { type: "opened", format: "hwp", pages: [A4] };
  const { el, button } = await edit("old.hwp", old);
  expect(el.querySelector(".hwp-edit .va-banner")).not.toBeNull();
  host().set(true);
  state.pick = async () => "C:\\docs\\new.hwp";
  handler().run("save");
  await vi.waitFor(() => { expect(state.bytes).toEqual(new Uint8Array([1, 2, 3])); });
  expect(state.alerts).toEqual([HWP_HWP3_SAVE_AS]);
  await vi.waitFor(() => { expect(el.querySelector(".hwp-edit .va-banner")).toBeNull(); });

  handler().run("finish");
  await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
  button.click();
  await vi.waitFor(() => { expect(studio.log.filter(m => m === "watchTheme")).toHaveLength(2); });
  await settle();
  expect(el.querySelector(".hwp-edit")).not.toBeNull();
  expect(el.querySelector(".hwp-edit .va-banner")).toBeNull();
  // 저장 now writes over new.hwp: no alert, no dialog.
  state.pick = async () => { throw new Error("no dialog expected"); };
  host().set(true);
  handler().run("save");
  await vi.waitFor(() => { expect(state.backups).toHaveLength(1); });
  await vi.waitFor(() => { expect(state.titles.at(-1)).toBe("new.hwp"); });
  expect(state.alerts).toEqual([HWP_HWP3_SAVE_AS]);
});
