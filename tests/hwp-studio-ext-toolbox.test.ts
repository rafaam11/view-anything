// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, expect, test } from "vitest";
import { currentStage, cycleToolbox, installToolbox, nextStage, type ToolboxStage } from "../src/office/hwp/studio-ext/toolbox";
import { HWP_TOOLBOX_HIDE_BASIC, HWP_TOOLBOX_HIDE_FORMAT, HWP_TOOLBOX_SHOW } from "../src/ui/strings";
import { type FakeAutomation, fakeAutomation } from "./studio-fakes";

const root = document.documentElement;
const set = (basic: "shown" | "hidden", format: "shown" | "hidden") => {
  root.dataset.toolboxBasic = basic;
  root.dataset.toolboxFormat = format;
};
const flip = (name: "toolboxBasic" | "toolboxFormat") => {
  root.dataset[name] = root.dataset[name] === "shown" ? "hidden" : "shown";
};

let automation: FakeAutomation;
let dispose: () => void;
const button = () => document.querySelector<HTMLButtonElement>("#menu-bar > button.menu-toolbox-toggle[data-cmd='ext:va-toolbox-cycle']");
const item = () => document.querySelector<HTMLElement>(".md-sub-panel > .md-item[data-cmd='ext:va-toolbox-cycle']");

/** A fake whose upstream toolbox commands flip the root attributes, as the studio's do. */
function toolboxAutomation(): FakeAutomation {
  const a = fakeAutomation();
  const execute = a.execute.bind(a);
  a.execute = (id, params, o) => {
    const result = execute(id, params, o);
    if (id === "view:toolbox-basic") flip("toolboxBasic");
    if (id === "view:toolbox-format") flip("toolboxFormat");
    return result;
  };
  return a;
}

beforeEach(() => {
  document.body.innerHTML = `<nav id="menu-bar"><div class="menu-item"><div class="md-sub"><div class="md-sub-panel">
    <div class="md-item" data-cmd="view:toolbox-basic"><span class="md-label">기본</span></div>
    <div class="md-item" data-cmd="view:toolbox-format"><span class="md-label">서식</span></div>
  </div></div></div><button id="toolbox-basic-toggle" data-cmd="view:toolbox-basic"></button></nav>`;
  set("shown", "shown");
  automation = toolboxAutomation();
  dispose = installToolbox(document, automation);
});

afterEach(() => {
  dispose();
  delete root.dataset.toolboxBasic;
  delete root.dataset.toolboxFormat;
});

test("nextStage walks all, format-only, none and back; an odd state goes to all", () => {
  expect([nextStage("all"), nextStage("format-only"), nextStage("none"), nextStage(null)]).toEqual(["format-only", "none", "all", "all"]);
});

test.each([
  ["shown", "shown", "all"],
  ["hidden", "shown", "format-only"],
  ["hidden", "hidden", "none"],
  ["shown", "hidden", null],
] as const)("basic %s + format %s is %s", (basic, format, stage) => {
  set(basic, format);
  expect(currentStage(root)).toBe(stage);
});

test("currentStage is null before the studio has set the attributes", () => {
  delete root.dataset.toolboxBasic;
  delete root.dataset.toolboxFormat;
  expect(currentStage(root)).toBeNull();
});

test.each([
  ["shown", "shown", [["view:toolbox-basic"]], "hidden", "shown"],
  ["hidden", "shown", [["view:toolbox-format"]], "hidden", "hidden"],
  ["hidden", "hidden", [["view:toolbox-basic"], ["view:toolbox-format"]], "shown", "shown"],
  ["shown", "hidden", [["view:toolbox-format"]], "shown", "shown"],
] as const)("cycleToolbox from %s/%s runs only what the next step needs", (basic, format, calls, nextBasic, nextFormat) => {
  set(basic, format);
  automation.calls.length = 0;
  cycleToolbox(root, automation);
  expect(automation.calls.map((c) => [c[0]])).toEqual(calls);
  expect([root.dataset.toolboxBasic, root.dataset.toolboxFormat]).toEqual([nextBasic, nextFormat]);
});

test("ext:va-toolbox-cycle is registered and cycles", () => {
  expect(automation.listCommands().map((c) => c.id)).toContain("ext:va-toolbox-cycle");
  automation.execute("ext:va-toolbox-cycle");
  expect(currentStage(root)).toBe<ToolboxStage>("format-only");
});

test.each([
  ["shown", "shown", HWP_TOOLBOX_HIDE_BASIC],
  ["hidden", "shown", HWP_TOOLBOX_HIDE_FORMAT],
  ["hidden", "hidden", HWP_TOOLBOX_SHOW],
] as const)("command label names the next step (%s/%s)", (basic, format, label) => {
  set(basic, format);
  expect(automation.label("ext:va-toolbox-cycle")).toBe(label);
});

test("the button is the last child of the menu bar and names the next step", () => {
  const b = button();
  expect(b).not.toBeNull();
  expect(b?.parentElement?.lastElementChild).toBe(b);
  expect(b?.type).toBe("button");
  expect(b?.getAttribute("aria-keyshortcuts")).toBe("Control+F1");
  expect(b?.getAttribute("aria-label")).toBe(HWP_TOOLBOX_HIDE_BASIC);
  expect(b?.title).toBe(`${HWP_TOOLBOX_HIDE_BASIC} (Ctrl+F1)`);
  expect(b?.classList.contains("active")).toBe(true);
});

test.each([
  ["shown", "shown", HWP_TOOLBOX_HIDE_BASIC, true],
  ["hidden", "shown", HWP_TOOLBOX_HIDE_FORMAT, true],
  ["hidden", "hidden", HWP_TOOLBOX_SHOW, false],
  ["shown", "hidden", HWP_TOOLBOX_SHOW, false],
] as const)("%s/%s: button and menu item say %s", async (basic, format, label, active) => {
  set(basic, format);
  await Promise.resolve();
  expect(button()?.getAttribute("aria-label")).toBe(label);
  expect(button()?.classList.contains("active")).toBe(active);
  expect(item()?.querySelector(".md-label")?.textContent).toBe(label);
});

test("a change of the attributes by other means (the 기본/서식 items) refreshes both", async () => {
  flip("toolboxBasic");
  await Promise.resolve();
  expect(button()?.getAttribute("aria-label")).toBe(HWP_TOOLBOX_HIDE_FORMAT);
  expect(item()?.querySelector(".md-label")?.textContent).toBe(HWP_TOOLBOX_HIDE_FORMAT);
});

test("the menu item is first in the 도구 상자 panel and shows Ctrl+F1", () => {
  const panel = document.querySelector(".md-sub-panel");
  expect(panel?.firstElementChild).toBe(item());
  expect(item()?.getAttribute("role")).toBe("menuitem");
  expect(item()?.querySelector(".md-shortcut")?.textContent).toBe("Ctrl+F1");
});

test("studio-ext.css hides the studio's own toolbox button and its Ctrl+F1 label on the basic item", () => {
  const css = readFileSync("src/office/hwp/studio-ext/studio-ext.css", "utf8");
  expect(css).toMatch(/#toolbox-basic-toggle\s*\{\s*display:\s*none\s*!important;/);
  expect(css).toMatch(/\.md-item\[data-cmd="view:toolbox-basic"\]\s*>\s*\.md-shortcut\s*\{\s*display:\s*none\s*!important;/);
});

test("cleanup removes what was added and stops refreshing", async () => {
  dispose();
  expect(button()).toBeNull();
  expect(item()).toBeNull();
  flip("toolboxBasic");
  await Promise.resolve();
  expect(document.querySelector("#toolbox-basic-toggle")).not.toBeNull();
  dispose = installToolbox(document, automation);
});
