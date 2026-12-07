// The host object the app reads through the same-origin iframe, and the app's file commands at the
// top of the studio's file menu. The commands only ask the app's handler (set by connectStudio) to
// act: saving, opening and leaving the editor stay with the app.
import { HWP_FINISH, HWP_OPEN, HWP_OPEN_BACKUPS, HWP_PRINT, HWP_SAVE, HWP_SAVE_AS } from "../../../ui/strings";
import type { StudioThemeMode, VaDeps, VaFileCommand, VaHost, VaHostHandler, VaStudioWindow } from "./contract";

/** The studio's own PDF print command. Printing is studio-side, so it never goes through the handler. */
const STUDIO_PRINT = "file:print-to-pdf";

/** The file menu's first items, top to bottom. Shortcuts are HWP 2024's. */
const FILE_MENU: readonly { command: VaFileCommand | "print"; label: string; shortcut?: string }[] = [
  { command: "open", label: HWP_OPEN, shortcut: "Alt+O" },
  { command: "save", label: HWP_SAVE, shortcut: "Alt+S" },
  { command: "save-as", label: HWP_SAVE_AS, shortcut: "Alt+V" },
  { command: "print", label: HWP_PRINT, shortcut: "Alt+P" },
  { command: "open-backups", label: HWP_OPEN_BACKUPS },
  { command: "finish", label: HWP_FINISH },
];

/**
 * Whether the studio can print where it runs. WebKitGTK shows no print dialog for the studio frame's
 * window.print(), so on Linux (but not Android) there is no print item or key (design spec §6).
 */
export function printSupported(userAgent: string): boolean {
  return !userAgent.includes("Linux") || userAgent.includes("Android");
}

export function installHost(deps: VaDeps, userAgent = window.navigator.userAgent): VaHost {
  const { automation, eventBus, wasm } = deps;
  let current: VaHostHandler | null = null;
  const menu = printSupported(userAgent) ? FILE_MENU : FILE_MENU.filter((item) => item.command !== "print");

  // Each item goes on top of the menu, so the last one goes in first.
  for (const { command, label, shortcut } of [...menu].reverse()) {
    const id = `ext:va-${command}` as const;
    automation.registerCommand({
      id,
      label,
      shortcutLabel: shortcut,
      canExecute:
        command === "print"
          ? () => current !== null && automation.isEnabled(STUDIO_PRINT)
          : () => current !== null && current.disabledReason(command) === null,
      execute:
        command === "print"
          ? () => void automation.execute(STUDIO_PRINT, undefined, { allowDialog: true })
          : () => current?.run(command),
    });
    automation.addMenuItem({ menuId: "file", commandId: id, position: "top" });
  }

  const host: VaHost = Object.freeze({
    isDirty: () => deps.dirty.isDirty(),
    onDirtyChanged: (l: (dirty: boolean) => void) =>
      eventBus.on("document-dirty-changed", (change: { dirty: boolean }) => l(change.dirty)),
    sourceFormat: () => {
      const format = wasm.getSourceFormat();
      return format === "hwp" || format === "hwpx" ? format : null;
    },
    pageCount: () => wasm.pageCount,
    exportWithReport: (format: "hwp" | "hwpx") =>
      format === "hwpx" ? wasm.exportHwpxWithReport() : wasm.exportHwpWithReport(),
    setThemeMode: (m: StudioThemeMode) => deps.setThemeMode(m),
    currentDraftId: () => deps.autosave.getCurrentDraftId(),
    setHostHandler: (h: VaHostHandler | null) => {
      current = h;
    },
    handler: () => current,
  });

  const win = window as VaStudioWindow;
  win.rhwpStudio ??= {};
  win.rhwpStudio.host = host;
  return host;
}
