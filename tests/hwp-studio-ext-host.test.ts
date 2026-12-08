// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fileCommandOf, VA_EXT_MARKER, type VaHostHandler } from "../src/office/hwp/studio-ext/contract";
import { installHost, printSupported } from "../src/office/hwp/studio-ext/host";
import { installVa } from "../src/office/hwp/studio-ext/index";
import { installLinkShim } from "../src/office/hwp/studio-ext/links";
import { HWP_CAPTION } from "../src/ui/strings";
import { fakeDeps, LINUX_UA, studioMenuBarHtml, WINDOWS_UA } from "./studio-fakes";

type StudioGlobal = { rhwpStudio?: { host?: unknown } };

const realOpen = window.open;

function fakeHandler() {
  return {
    run: vi.fn(),
    appKey: vi.fn(),
    openExternal: vi.fn(),
    disabledReason: (() => null) as VaHostHandler["disabledReason"],
  };
}

beforeEach(() => {
  window.open = realOpen;
});

afterEach(() => {
  window.open = realOpen;
  delete (window as StudioGlobal).rhwpStudio;
});

test("installHost freezes the host on window.rhwpStudio", () => {
  (window as StudioGlobal).rhwpStudio = {};
  const host = installHost(fakeDeps());
  const studio = (window as StudioGlobal).rhwpStudio;
  expect(studio?.host).toBe(host);
  expect(Object.isFrozen(studio?.host)).toBe(true);
});

test("installHost creates window.rhwpStudio when the studio has not", () => {
  const host = installHost(fakeDeps());
  expect((window as StudioGlobal).rhwpStudio?.host).toBe(host);
});

test("onDirtyChanged follows document-dirty-changed until unsubscribed", () => {
  const deps = fakeDeps();
  const host = installHost(deps);
  const listener = vi.fn();
  const off = host.onDirtyChanged(listener);
  deps.eventBus.emit("document-dirty-changed", { dirty: true });
  expect(listener).toHaveBeenCalledWith(true);
  off();
  deps.eventBus.emit("document-dirty-changed", { dirty: false });
  expect(listener).toHaveBeenCalledTimes(1);
});

test("the host reads and exports through the studio's deps", () => {
  const deps = fakeDeps();
  const host = installHost(deps);
  const report = host.exportWithReport("hwpx");
  expect(deps.wasm.exportHwpxWithReport).toHaveBeenCalled();
  expect(deps.wasm.exportHwpWithReport).not.toHaveBeenCalled();
  expect(report.bytes).toEqual(new Uint8Array([1, 2, 3]));
  host.exportWithReport("hwp");
  expect(deps.wasm.exportHwpWithReport).toHaveBeenCalled();

  deps.dirty.isDirty.mockReturnValue(true);
  expect(host.isDirty()).toBe(true);
  expect(host.pageCount()).toBe(3);
  expect(host.currentDraftId()).toBe("draft-1");
  host.setThemeMode("dark");
  expect(deps.setThemeMode).toHaveBeenCalledWith("dark");
});

test("sourceFormat is hwp or hwpx, anything else is null", () => {
  const deps = fakeDeps();
  const host = installHost(deps);
  expect(host.sourceFormat()).toBe("hwpx");
  deps.wasm.getSourceFormat.mockReturnValue("hwp");
  expect(host.sourceFormat()).toBe("hwp");
  deps.wasm.getSourceFormat.mockReturnValue("pdf");
  expect(host.sourceFormat()).toBeNull();
});

test("file commands are enabled only with a handler that gives no reason", () => {
  const { automation, ...rest } = fakeDeps();
  const host = installHost({ automation, ...rest });
  expect(automation.isEnabled("ext:va-save")).toBe(false);
  expect(host.handler()).toBeNull();

  const handler = fakeHandler();
  host.setHostHandler(handler);
  expect(host.handler()).toBe(handler);
  expect(automation.isEnabled("ext:va-save")).toBe(true);

  handler.disabledReason = () => "저장하는 중입니다";
  expect(automation.isEnabled("ext:va-save")).toBe(false);

  automation.execute("ext:va-finish");
  expect(handler.run).toHaveBeenCalledWith("finish");

  handler.disabledReason = (c) => (c === "save-as" ? "저장하는 중입니다" : null);
  expect(automation.isEnabled("ext:va-save")).toBe(true);
  expect(automation.isEnabled("ext:va-save-as")).toBe(false);

  host.setHostHandler(null);
  expect(host.handler()).toBeNull();
  expect(automation.isEnabled("ext:va-open")).toBe(false);
});

test("each file command runs its own name", () => {
  const { automation, ...rest } = fakeDeps();
  const host = installHost({ automation, ...rest });
  const handler = fakeHandler();
  host.setHostHandler(handler);
  for (const id of ["ext:va-open", "ext:va-save", "ext:va-save-as", "ext:va-open-backups", "ext:va-finish"]) {
    automation.execute(id);
  }
  expect(handler.run.mock.calls.map((c) => c[0])).toEqual(["open", "save", "save-as", "open-backups", "finish"]);
});

test("print asks the studio's print-to-pdf and never goes through the handler", () => {
  const { automation, ...rest } = fakeDeps();
  const host = installHost({ automation, ...rest }, WINDOWS_UA);
  expect(automation.isEnabled("ext:va-print")).toBe(false);

  const handler = fakeHandler();
  host.setHostHandler(handler);
  automation.enabled["file:print-to-pdf"] = false;
  expect(automation.isEnabled("ext:va-print")).toBe(false);

  automation.enabled["file:print-to-pdf"] = true;
  expect(automation.isEnabled("ext:va-print")).toBe(true);
  automation.execute("ext:va-print");
  expect(automation.calls).toContainEqual(["file:print-to-pdf", undefined, { allowDialog: true }]);
  expect(handler.run).not.toHaveBeenCalled();

  host.setHostHandler(null);
  expect(automation.isEnabled("ext:va-print")).toBe(false);
});

test("the file menu starts with the app's commands, labels and shortcuts", () => {
  const { automation, ...rest } = fakeDeps();
  installHost({ automation, ...rest }, WINDOWS_UA);
  expect(automation.menuOrder("file").slice(0, 6)).toEqual([
    "ext:va-open",
    "ext:va-save",
    "ext:va-save-as",
    "ext:va-print",
    "ext:va-open-backups",
    "ext:va-finish",
  ]);
  expect(automation.menuOrder("file")[6]).toBe("file:new-doc");
  expect(automation.shortcut("ext:va-print")).toBe("Alt+P");
  expect(automation.label("ext:va-print")).toBe("인쇄…");
  expect(automation.shortcut("ext:va-open")).toBe("Alt+O");
  expect(automation.shortcut("ext:va-save")).toBe("Alt+S");
  expect(automation.shortcut("ext:va-save-as")).toBe("Alt+V");
  expect(automation.shortcut("ext:va-finish")).toBeUndefined();
  expect(automation.label("ext:va-open")).toBe("열기…");
  expect(automation.label("ext:va-save")).toBe("저장");
  expect(automation.label("ext:va-save-as")).toBe("다른 이름으로 저장…");
  expect(automation.label("ext:va-open-backups")).toBe("백업 폴더 열기");
  expect(automation.label("ext:va-finish")).toBe("편집 끝내기");
});

test("printSupported is false on Linux only, not on Windows or Android", () => {
  expect(printSupported(LINUX_UA)).toBe(false);
  expect(printSupported(WINDOWS_UA)).toBe(true);
  expect(printSupported("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36")).toBe(true);
});

test.each([
  ["Linux (WebKitGTK)", LINUX_UA, false],
  ["Windows (WebView2)", WINDOWS_UA, true],
])("the print command and its menu item exist only where printing works: %s", (_, userAgent, print) => {
  const { automation, ...rest } = fakeDeps();
  installHost({ automation, ...rest }, userAgent);
  expect(automation.listCommands().some((c) => c.id === "ext:va-print")).toBe(print);
  expect(automation.menuOrder("file").includes("ext:va-print")).toBe(print);
  const app = ["ext:va-open", "ext:va-save", "ext:va-save-as", "ext:va-open-backups", "ext:va-finish"];
  expect(automation.menuOrder("file").filter((id) => id !== "ext:va-print").slice(0, 6)).toEqual([...app, "file:new-doc"]);
});

test("fileCommandOf names the five file commands only", () => {
  expect(fileCommandOf("ext:va-save-as")).toBe("save-as");
  expect(fileCommandOf("ext:va-open")).toBe("open");
  expect(fileCommandOf("ext:va-save")).toBe("save");
  expect(fileCommandOf("ext:va-open-backups")).toBe("open-backups");
  expect(fileCommandOf("ext:va-finish")).toBe("finish");
  expect(fileCommandOf("ext:va-print")).toBeNull();
  expect(fileCommandOf("ext:va-caption")).toBeNull();
  expect(fileCommandOf("file:save")).toBeNull();
  expect(fileCommandOf("save")).toBeNull();
});

test("the link shim hands about:blank navigations to the host", () => {
  const original = vi.fn(() => null);
  window.open = original;
  const open = vi.fn();
  const dispose = installLinkShim(window, open);

  const w = window.open("about:blank", "_blank");
  expect(w).not.toBeNull();
  if (!w) return;
  w.opener = null;
  w.location.replace("https://a.example/");
  expect(open).toHaveBeenCalledWith("https://a.example/");
  expect(original).not.toHaveBeenCalled();

  const w2 = window.open("about:blank");
  if (w2) w2.location.href = "https://c.example/";
  expect(open).toHaveBeenCalledWith("https://c.example/");

  window.open("https://b.example/");
  expect(original).toHaveBeenCalledWith("https://b.example/");

  dispose();
  expect(window.open).toBe(original);
});

test("installVa marks the document and sends links to the host handler", () => {
  document.body.innerHTML = studioMenuBarHtml();
  window.open = vi.fn(() => null);
  installVa(fakeDeps());
  expect(document.documentElement.dataset.vaExt).toBe(VA_EXT_MARKER);

  window.open("about:blank")?.location.replace("https://a.example/");

  const host = (window as StudioGlobal).rhwpStudio?.host as ReturnType<typeof installHost>;
  const handler = fakeHandler();
  host.setHostHandler(handler);
  window.open("about:blank")?.location.replace("https://b.example/");
  expect(handler.openExternal).toHaveBeenCalledTimes(1);
  expect(handler.openExternal).toHaveBeenCalledWith("https://b.example/");
});

test("installVa adds 캡션 넣기 and the HWP 2024 keys, which reach the host handler", () => {
  document.body.innerHTML = studioMenuBarHtml();
  const deps = fakeDeps({ inTable: true });
  installVa(deps);
  expect(document.querySelector<HTMLElement>('[data-menu="table"]')?.hidden).toBe(false);
  deps.automation.getContext().inTable = false;
  deps.eventBus.emit("cursor-cell-changed");
  expect(document.querySelector<HTMLElement>('[data-menu="table"]')?.hidden).toBe(true);
  deps.automation.getContext().inTable = true;
  expect(deps.automation.label("ext:va-caption")).toBe(HWP_CAPTION);

  const host = (window as StudioGlobal).rhwpStudio?.host as ReturnType<typeof installHost>;
  const handler = fakeHandler();
  host.setHostHandler(handler);
  const press = (init: KeyboardEventInit) => document.body.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  press({ code: "KeyS", key: "s", ctrlKey: true });
  expect(handler.run).toHaveBeenCalledWith("save");
  press({ code: "F11", key: "F11" });
  expect(handler.appKey).toHaveBeenCalledWith({ code: "F11", key: "F11", ctrlKey: false, shiftKey: false, altKey: false, metaKey: false });
  press({ code: "KeyN", key: "n", ctrlKey: true });
  press({ code: "KeyC", key: "c" });
  expect(deps.automation.calls.map((c) => c[0])).toEqual(["ext:va-save", "ext:va-caption", "table:caption-toggle"]);
});
