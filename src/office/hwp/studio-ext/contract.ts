// What the vendored rhwp-studio hands the app's extension (patch 03 calls installVa(deps) in the
// studio's main.ts), described by shape so nothing here imports studio code. App code outside
// studio-ext/ may only `import type` from this file.

/**
 * Set on the studio document by installVa (index.ts) and nowhere else. The bundle check looks for it
 * to tell studio-ext code apart from app code.
 */
export const VA_EXT_MARKER = "va-studio-ext:1";

export type StudioThemeMode = "system" | "light" | "dark";

export interface EditorContextLike {
  hasDocument: boolean;
  inTable: boolean;
  inCellSelectionMode: boolean;
  inTableObjectSelection: boolean;
  inPictureObjectSelection: boolean;
  isFormMode: boolean;
}

export interface ExtCommandLike {
  id: `ext:${string}`;
  label: string;
  shortcutLabel?: string;
  canExecute?(ctx: EditorContextLike): boolean;
  execute(services: unknown, params?: unknown): void;
}

export interface AutomationLike {
  isEnabled(id: string): boolean;
  execute(id: string, params?: unknown, o?: { allowDialog?: boolean }): { ok: boolean; reason?: string };
  getContext(): EditorContextLike;
  listCommands(): { id: string }[];
  registerCommand(def: ExtCommandLike): void;
  addMenuItem(o: { menuId: string; commandId: string; position?: "top" | "bottom" }): void;
}

export interface EventBusLike {
  on(event: string, handler: (payload: any) => void): () => void;
}

export interface ExportReport {
  bytes: Uint8Array;
  contentLoss: unknown;
}

export interface WasmLike {
  exportHwpWithReport(): ExportReport;
  exportHwpxWithReport(): ExportReport;
  getSourceFormat(): string;
  readonly pageCount: number;
}

export interface VaDeps {
  automation: AutomationLike;
  eventBus: EventBusLike;
  dirty: { isDirty(): boolean };
  wasm: WasmLike;
  autosave: { getCurrentDraftId(): string | null };
  setThemeMode(mode: StudioThemeMode): void;
}

/** The app's file commands in the studio's file menu, registered as `ext:va-<name>`. */
export type VaFileCommand = "save" | "save-as" | "open" | "open-backups" | "finish";

const FILE_COMMANDS: readonly VaFileCommand[] = ["save", "save-as", "open", "open-backups", "finish"];

/** "ext:va-save-as" → "save-as"; any other id (ext:va-print, built-in commands) → null. */
export function fileCommandOf(id: string): VaFileCommand | null {
  const name = id.startsWith("ext:va-") ? id.slice("ext:va-".length) : null;
  return FILE_COMMANDS.find((c) => c === name) ?? null;
}

/** A keydown the studio hands back to the app, as KeyboardEventInit fields. */
export interface VaKeyInit {
  code: string;
  key: string;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}

/** The app's side of the host, set by connectStudio once the studio is connected. */
export interface VaHostHandler {
  run(c: VaFileCommand): void;
  appKey(init: VaKeyInit): void;
  /** A link the user followed; the app checks the scheme before opening anything. */
  openExternal(href: string): void;
  /** Why the command cannot run now, or null when it can. */
  disabledReason(c: VaFileCommand): string | null;
}

/** What installHost (host.ts) leaves, frozen, at `window.rhwpStudio.host` in the studio iframe. */
export interface VaHost {
  isDirty(): boolean;
  onDirtyChanged(l: (dirty: boolean) => void): () => void;
  sourceFormat(): "hwp" | "hwpx" | null;
  pageCount(): number;
  exportWithReport(format: "hwp" | "hwpx"): ExportReport;
  setThemeMode(m: StudioThemeMode): void;
  currentDraftId(): string | null;
  setHostHandler(h: VaHostHandler | null): void;
  handler(): VaHostHandler | null;
}

/** The studio window as far as the host goes; main.ts creates `rhwpStudio` before installVa runs. */
export type VaStudioWindow = Window & { rhwpStudio?: { host?: VaHost } };
