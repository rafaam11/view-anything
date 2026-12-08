// The app's extension of the studio. It is bundled into the studio (alias `@va-studio-ext` in
// vite.studio.config.ts) and runs inside the studio iframe, never in the app: app code must not
// import this file. It may import only from this folder and src/ui/strings.ts, and reaches the
// studio only through the deps it is given.
import { fileCommandOf, VA_EXT_MARKER, type VaDeps } from "./contract";
import { installHost } from "./host";
import { installKeys, registerCaption } from "./keys";
import { installLinkShim } from "./links";
import { installMenuKeys } from "./menu-keys";
import { disabledReason, installMenuState } from "./menu-state";
import { arrangeMenus } from "./menus";
import { installToolbox } from "./toolbox";

/** Called once by the studio's main.ts at startup (vendor patch 03). */
export function installVa(deps: VaDeps): void {
  document.documentElement.dataset.vaExt = VA_EXT_MARKER;
  const host = installHost(deps);
  installLinkShim(window, (href) => host.handler()?.openExternal(href));
  registerCaption(deps.automation);
  const menus = arrangeMenus(document);
  const updateTabs = () => menus.update(deps.automation.getContext());
  updateTabs();
  for (const event of ["command-state-changed", "picture-object-selection-changed", "table-object-selection-changed", "cursor-cell-changed"]) {
    deps.eventBus.on(event, updateTabs);
  }
  installToolbox(document, deps.automation);
  installKeys(window, { automation: deps.automation, handler: () => host.handler() });
  installMenuKeys(document, () => document.querySelector<HTMLElement>('textarea[aria-label="문서 편집 입력"]')?.focus());
  installMenuState(document, (id) => {
    const command = fileCommandOf(id);
    return disabledReason(id, {
      registered: deps.automation.listCommands().some((c) => c.id === id),
      ctx: deps.automation.getContext(),
      ownReason: command ? (host.handler()?.disabledReason(command) ?? null) : null,
    });
  });
}
