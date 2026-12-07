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
