// Toolbox cycling (design spec "도구상자 접기"): both shown, then the basic toolbox hidden, then both
// hidden, then back. The steps are the studio's own view:toolbox-basic / view:toolbox-format commands,
// which keep the setting; the state is read from the root attributes they maintain.
import { HWP_TOOLBOX_HIDE_BASIC, HWP_TOOLBOX_HIDE_FORMAT, HWP_TOOLBOX_SHOW } from "../../../ui/strings";
import type { AutomationLike } from "./contract";

export type ToolboxStage = "all" | "format-only" | "none";

const CYCLE_ID = "ext:va-toolbox-cycle";
const SHORTCUT = "Ctrl+F1";
const NEXT: Readonly<Record<ToolboxStage, ToolboxStage>> = { all: "format-only", "format-only": "none", none: "all" };
const LABEL: Readonly<Record<ToolboxStage, string>> = {
  all: HWP_TOOLBOX_HIDE_BASIC,
  "format-only": HWP_TOOLBOX_HIDE_FORMAT,
  none: HWP_TOOLBOX_SHOW,
};

/** The step after `stage`; a state the cycle never produces (basic shown, format hidden) goes to "all". */
export function nextStage(stage: ToolboxStage | null): ToolboxStage {
  return stage ? NEXT[stage] : "all";
}

/** The name of the step that follows `stage` (LABEL is keyed by the current stage); shared by every surface. */
function stepLabel(stage: ToolboxStage | null): string {
  return stage ? LABEL[stage] : HWP_TOOLBOX_SHOW;
}

/** The stage the root attributes describe, or null for basic shown with format hidden or unset attributes. */
export function currentStage(root: HTMLElement): ToolboxStage | null {
  const basic = root.dataset.toolboxBasic === "shown";
  const format = root.dataset.toolboxFormat === "shown";
  if (root.dataset.toolboxBasic === undefined || root.dataset.toolboxFormat === undefined) return null;
  if (basic && format) return "all";
  if (!basic && format) return "format-only";
  if (!basic && !format) return "none";
  return null;
}

const SHOWN: Readonly<Record<ToolboxStage, { basic: boolean; format: boolean }>> = {
  all: { basic: true, format: true },
  "format-only": { basic: false, format: true },
  none: { basic: false, format: false },
};

/** Runs the studio's toggles only as often as the next stage needs. */
export function cycleToolbox(root: HTMLElement, automation: AutomationLike): void {
  const target = SHOWN[nextStage(currentStage(root))];
  if ((root.dataset.toolboxBasic === "shown") !== target.basic) automation.execute("view:toolbox-basic");
  if ((root.dataset.toolboxFormat === "shown") !== target.format) automation.execute("view:toolbox-format");
}

/**
 * Registers ext:va-toolbox-cycle, adds the menu-bar end button (the studio document has no base.css,
 * so it is built here) and the first item of 보기 > 도구 상자, and keeps both named after the next
 * step. Clicks on the button go through the menu bar's own `.menu-command` dispatch.
 */
export function installToolbox(doc: Document, automation: AutomationLike): () => void {
  const root = doc.documentElement;
  automation.registerCommand({
    id: CYCLE_ID,
    // A getter: the command palette reads def.label each time it opens.
    get label() {
      return stepLabel(currentStage(root));
    },
    shortcutLabel: SHORTCUT,
    execute: () => cycleToolbox(root, automation),
  });

  const button = doc.createElement("button");
  button.type = "button";
  button.className = "menu-command menu-toolbox-toggle";
  button.dataset.cmd = CYCLE_ID;
  button.setAttribute("aria-keyshortcuts", "Control+F1");
  doc.querySelector("#menu-bar")?.append(button);

  const item = doc.createElement("div");
  item.className = "md-item";
  item.setAttribute("role", "menuitem");
  item.dataset.cmd = CYCLE_ID;
  const icon = doc.createElement("span");
  icon.className = "md-icon";
  const name = doc.createElement("span");
  name.className = "md-label";
  const shortcut = doc.createElement("span");
  shortcut.className = "md-shortcut";
  shortcut.textContent = SHORTCUT;
  item.append(icon, name, shortcut);
  doc.querySelector(".md-item[data-cmd='view:toolbox-basic']")?.parentElement?.prepend(item);

  const refresh = () => {
    const stage = currentStage(root);
    const label = stepLabel(stage);
    // The chevron points up (collapse) while there is something to hide.
    button.classList.toggle("active", stage === "all" || stage === "format-only");
    button.setAttribute("aria-label", label);
    button.title = `${label} (${SHORTCUT})`;
    name.textContent = label;
  };
  refresh();
  const observer = new MutationObserver(refresh);
  observer.observe(root, { attributes: true, attributeFilter: ["data-toolbox-basic", "data-toolbox-format"] });

  return () => {
    observer.disconnect();
    button.remove();
    item.remove();
  };
}
