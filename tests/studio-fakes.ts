// Stand-ins for what the vendored rhwp-studio hands installVa (src/office/hwp/studio-ext/contract.ts),
// so studio-ext code can be tested without the studio or its wasm.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import type {
  AutomationLike,
  EditorContextLike,
  ExportReport,
  ExtCommandLike,
} from "../src/office/hwp/studio-ext/contract";

/** The studio frame's user agent in the app on Linux (WebKitGTK), where it cannot print. */
export const LINUX_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko)";
/**
 * The same on Windows (WebView2). Tests that print pass it: happy-dom's own user agent names the OS
 * the tests run on, Linux in CI.
 */
export const WINDOWS_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0";

/** The menu bar of the vendored studio's index.html, as the static markup before installVa. */
export function studioMenuBarHtml(): string {
  const html = readFileSync("vendor/rhwp/rhwp-studio/index.html", "utf8");
  const match = /<nav id="menu-bar"[\s\S]*?<\/nav>/.exec(html);
  if (!match) throw new Error("menu bar not found in the studio index.html");
  return match[0];
}

const CONTEXT: EditorContextLike = {
  hasDocument: true,
  inTable: false,
  inCellSelectionMode: false,
  inTableObjectSelection: false,
  inPictureObjectSelection: false,
  isFormMode: false,
};

type ExecuteOptions = { allowDialog?: boolean } | undefined;

export interface FakeAutomation extends AutomationLike {
  /** isEnabled of ids nobody registered (built-in studio commands); missing means true. */
  enabled: Record<string, boolean>;
  /** Every execute call, in order. */
  calls: [string, unknown, ExecuteOptions][];
  menuOrder(menuId: string): string[];
  shortcut(id: string): string | undefined;
  label(id: string): string | undefined;
}

/**
 * Registered `ext:*` commands are enabled by their canExecute; execute records the call and then runs
 * the registered command. The file menu starts with a few built-in items, like the studio's.
 */
export function fakeAutomation(ctx: Partial<EditorContextLike> = {}): FakeAutomation {
  const context: EditorContextLike = { ...CONTEXT, ...ctx };
  const commands = new Map<string, ExtCommandLike>();
  const menus = new Map<string, string[]>([["file", ["file:new-doc", "file:open", "file:save"]]]);
  const automation: FakeAutomation = {
    enabled: {},
    calls: [],
    isEnabled(id) {
      const def = commands.get(id);
      if (!def) return automation.enabled[id] ?? true;
      return def.canExecute ? def.canExecute(automation.getContext()) : true;
    },
    execute(id, params, o) {
      automation.calls.push([id, params, o]);
      commands.get(id)?.execute(undefined, params);
      return { ok: true };
    },
    getContext: () => context,
    listCommands: () => [...commands.keys()].map((id) => ({ id })),
    registerCommand(def) {
      commands.set(def.id, def);
    },
    addMenuItem({ menuId, commandId, position }) {
      if (!commands.has(commandId)) throw new Error(`unregistered command: ${commandId}`);
      const items = (menus.get(menuId) ?? []).filter((id) => id !== commandId);
      if (position === "top") items.unshift(commandId);
      else items.push(commandId);
      menus.set(menuId, items);
    },
    menuOrder: (menuId) => [...(menus.get(menuId) ?? [])],
    shortcut: (id) => commands.get(id)?.shortcutLabel,
    label: (id) => commands.get(id)?.label,
  };
  return automation;
}

export function fakeEventBus() {
  const handlers = new Map<string, Set<(payload: any) => void>>();
  return {
    on(event: string, handler: (payload: any) => void): () => void {
      let set = handlers.get(event);
      if (!set) handlers.set(event, (set = new Set()));
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    },
    emit(event: string, payload?: unknown): void {
      for (const handler of [...(handlers.get(event) ?? [])]) handler(payload);
    },
  };
}

export function fakeWasm() {
  const report = (): ExportReport => ({ bytes: new Uint8Array([1, 2, 3]), contentLoss: { losses: [] } });
  return {
    exportHwpWithReport: vi.fn(report),
    exportHwpxWithReport: vi.fn(report),
    getSourceFormat: vi.fn(() => "hwpx"),
    pageCount: 3,
  };
}

export function fakeDeps(ctx?: Partial<EditorContextLike>) {
  return {
    automation: fakeAutomation(ctx),
    eventBus: fakeEventBus(),
    dirty: { isDirty: vi.fn(() => false) },
    wasm: fakeWasm(),
    autosave: { getCurrentDraftId: vi.fn((): string | null => "draft-1") },
    setThemeMode: vi.fn(),
  };
}
