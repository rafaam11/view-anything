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
}));
vi.mock("../src/platform", () => ({ platform: {
  fileSize: async () => state.size >= 0 ? state.size : state.bytes.length,
  readFileRaw: async () => state.bytes.slice().buffer,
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
  saveDialog: async () => state.pick ? state.pick() : null,
  hwpBackupDir: async (key: string) => { state.dirs.push(key); return `C:\\backups\\${key}`; },
  openWithDefaultApp: async (path: string) => { state.shown.push(path); },
  openExternal: async (url: string) => { state.opened.push(url); },
  alert: async (message: string) => { state.alerts.push(message); },
  copyText: async () => {},
  setWindowTitle: async (title: string) => { state.titles.push(title); },
  confirmDiscard: async (text: string, label?: string) => { state.asked.push([text, label]); return state.decide ? state.decide() : state.answer; },
  onCloseRequested: async (allow: () => Promise<boolean>) => { state.close = allow; },
} }));
vi.mock("@rhwp/core/rhwp_bg.wasm?url", () => ({ default: "/assets/rhwp_bg-T.wasm" }));

/** Stands in for the studio: the frame, the request port and the host the app extension leaves. */
const studio = vi.hoisted(() => {
  class FakeHost {
    dirty = false;
    readonly listeners = new Set<(dirty: boolean) => void>();
    current: unknown = null;
    isDirty() { return this.dirty; }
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
  };
});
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
import { EDIT_MAX_BYTES, ENTRY_TIMEOUT_MS, enterEdit } from "../src/office/hwp/edit/edit-mode";
import { StudioConnectError } from "../src/office/hwp/edit/studio-host";
import viewer from "../src/office/hwp/viewer";
import { approveUpdateUnload, lockUpdateInput, updateDirty } from "../src/update/guard";
import { DISCARD, DISCARD_CLOSE, HWP_BACKUP_FAILED, HWP_EDIT_FAILED, HWP_HWP3_SAVE_AS, HWP_SAVING } from "../src/ui/strings";

const SAMPLE = new Uint8Array(readFileSync(resolve(__dirname, "fixtures/hwp/sample.hwpx")));
const A4 = { width: 793.7, height: 1122.5 };

class FakeWorker {
  static all: FakeWorker[] = [];
  static reply: FromWorker = { type: "opened", format: "hwpx", pages: [A4] };
  onmessage: ((e: MessageEvent<FromWorker>) => void) | null = null;
  onerror: ((e: ErrorEvent) => void) | null = null;
  sent: ToWorker[] = [];
  terminated = false;
  constructor() { FakeWorker.all.push(this); }
  postMessage(message: ToWorker) {
    this.sent.push(message);
    if (message.type === "open") queueMicrotask(() => this.onmessage?.({ data: FakeWorker.reply } as MessageEvent<FromWorker>));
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
    backups: [], hold: null, pick: null, dirs: [], shown: [],
  });
  Object.assign(studio, { log: [], hosts: [], fail: null, answer: studio.loaded, calls: [], wasmUrl: "", disposed: 0 });
  FakeWorker.all = [];
  FakeWorker.reply = { type: "opened", format: "hwpx", pages: [A4] };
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

test.each([["timeout", "no answer in 10000 ms"], ["load", "the studio page failed to load"]] as const)(
  "a studio that fails to connect (%s) gives the read view back with the same bytes",
  async (reason, detail) => {
    studio.fail = reason;
    const { el, button, bar } = await open();
    button.click();
    await vi.waitFor(() => { expect(el.querySelector(".hwp-pages")).not.toBeNull(); });
    expect(state.alerts).toEqual([`${HWP_EDIT_FAILED} ${detail}`]);
    expect(el.querySelector("iframe")).toBeNull();
    expect(el.querySelector(".hwp-edit")).toBeNull();
    expect(FakeWorker.all).toHaveLength(2);
    expect(FakeWorker.all[1].document).toEqual(SAMPLE);
    expect(bar.hidden).toBe(false);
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
  await vi.waitFor(() => { expect(state.alerts).toEqual([HWP_BACKUP_FAILED]); });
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
  expect(exits).toEqual([{ path: "C:\\a.hwpx", name: "a.hwpx", bytes: SAMPLE }]);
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
