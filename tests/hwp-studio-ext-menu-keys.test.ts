// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { EditorContextLike } from "../src/office/hwp/studio-ext/contract";
import { installKeys } from "../src/office/hwp/studio-ext/keys";
import { installMenuKeys } from "../src/office/hwp/studio-ext/menu-keys";
import { arrangeMenus } from "../src/office/hwp/studio-ext/menus";
import { disabledReason, installMenuState } from "../src/office/hwp/studio-ext/menu-state";
import { fakeAutomation, studioMenuBarHtml } from "./studio-fakes";

const CTX: EditorContextLike = {
  hasDocument: true,
  inTable: false,
  inCellSelectionMode: false,
  inTableObjectSelection: false,
  inPictureObjectSelection: false,
  isFormMode: false,
};

const EDIT_INPUT = "문서 편집 입력";

/** The vendor MenuBar's event handling (menu-bar.ts), reduced to what menu-keys drives. */
function fakeMenuBar(disabled: (cmd: string) => boolean = () => false): void {
  const bar = document.querySelector("#menu-bar") as HTMLElement;
  let open: HTMLElement | null = null;
  const closeAll = () => {
    open?.classList.remove("open");
    open = null;
  };
  const refresh = (menu: HTMLElement) => {
    for (const item of menu.querySelectorAll<HTMLElement>(".md-item[data-cmd]")) {
      item.classList.toggle("disabled", disabled(item.dataset.cmd as string));
    }
  };
  const show = (item: HTMLElement) => {
    open?.classList.remove("open");
    item.classList.add("open");
    open = item;
    refresh(item);
  };
  for (const item of bar.querySelectorAll<HTMLElement>(".menu-item")) {
    const title = item.querySelector(".menu-title") as HTMLElement;
    title.addEventListener("mousedown", (e) => {
      e.preventDefault();
      if (open === item) closeAll();
      else show(item);
    });
    title.addEventListener("mouseenter", () => {
      if (open && open !== item) show(item);
    });
  }
  bar.addEventListener("click", (e) => {
    const target = (e.target as HTMLElement).closest<HTMLElement>(".md-item[data-cmd]");
    if (!target || target.classList.contains("disabled")) return;
    closeAll();
  });
  document.addEventListener("mousedown", (e) => {
    if (open && !bar.contains(e.target as Node)) closeAll();
  });
  document.addEventListener("keydown", (e) => {
    if (open && e.key === "Escape") closeAll();
  });
}

const menu = (id: string) => document.querySelector<HTMLElement>(`.menu-item[data-menu="${id}"]`) as HTMLElement;
const title = (id: string) => menu(id).querySelector<HTMLElement>(".menu-title") as HTMLElement;
const item = (cmd: string) => document.querySelector<HTMLElement>(`.md-item[data-cmd="${cmd}"]`) as HTMLElement;
const isOpen = (id: string) => menu(id).classList.contains("open");

function press(target: Element | Window, key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key, code: key, ...init });
  target.dispatchEvent(e);
  return e;
}
function release(target: Element | Window, key: string): void {
  target.dispatchEvent(new KeyboardEvent("keyup", { bubbles: true, cancelable: true, key, code: key }));
}

let focusEditor: ReturnType<typeof vi.fn>;
let keys: ReturnType<typeof installMenuKeys>;
let editor: HTMLTextAreaElement;
let menus: ReturnType<typeof arrangeMenus>;

beforeEach(() => {
  document.body.innerHTML = studioMenuBarHtml();
  editor = document.createElement("textarea");
  editor.setAttribute("aria-label", EDIT_INPUT);
  document.body.append(editor);
  menus = arrangeMenus(document);
  fakeMenuBar();
  focusEditor = vi.fn();
  keys = installMenuKeys(document, focusEditor as () => void);
  editor.focus();
});
afterEach(() => keys.dispose());

test("roles and roving tabindex", () => {
  const bar = document.querySelector("#menu-bar") as HTMLElement;
  expect(bar.getAttribute("role")).toBe("menubar");
  const titles = [...bar.querySelectorAll<HTMLElement>(".menu-title")];
  expect(titles.every((t) => t.getAttribute("role") === "menuitem")).toBe(true);
  expect(titles.filter((t) => t.tabIndex === 0)).toEqual([titles[0]]);
  expect(bar.querySelector(".menu-dropdown")?.getAttribute("role")).toBe("menu");
  expect(bar.querySelector(".md-sep")?.getAttribute("role")).toBe("separator");
  title("edit").focus();
  expect(title("edit").tabIndex).toBe(0);
  expect(title("file").tabIndex).toBe(-1);
});

test("Alt pressed and released alone focuses the first menu title", () => {
  press(window, "Alt", { altKey: true });
  release(window, "Alt");
  expect(document.activeElement).toBe(title("file"));
});

test.each(["blur", "visibilitychange"])("Alt down, then %s, then Alt up does not focus the menu", (type) => {
  press(window, "Alt", { altKey: true });
  if (type === "visibilitychange") {
    Object.defineProperty(document, "hidden", { configurable: true, value: true });
    document.dispatchEvent(new Event(type));
    Reflect.deleteProperty(document, "hidden");
  } else window.dispatchEvent(new Event(type));
  release(window, "Alt");
  expect(document.activeElement).not.toBe(title("file"));
});

test("a key between Alt down and up cancels the focus move, with the real keys installed", () => {
  const automation = fakeAutomation();
  const off = installKeys(window, { automation, handler: () => null });
  press(window, "Alt", { altKey: true });
  press(editor, "s", { altKey: true, code: "KeyS" });
  release(window, "Alt");
  expect(document.activeElement).toBe(editor);
  off();
});

test("F10 focuses the first menu title", () => {
  const e = press(editor, "F10");
  expect(document.activeElement).toBe(title("file"));
  expect(e.defaultPrevented).toBe(true);
  keys.focusFirst();
  expect(document.activeElement).toBe(title("file"));
});

test("arrow keys move between titles, skipping hidden tabs and wrapping", () => {
  title("page").focus();
  press(title("page"), "ArrowRight");
  expect(document.activeElement).toBe(title("review"));
  title("tool").focus();
  press(title("tool"), "ArrowRight");
  expect(document.activeElement).toBe(title("file"));
  press(title("file"), "ArrowLeft");
  expect(document.activeElement).toBe(title("tool"));
});

test("with a menu open, ArrowRight sends mouseenter to the next title and opens it", () => {
  const enter = vi.fn();
  title("edit").addEventListener("mouseenter", enter);
  title("file").focus();
  press(title("file"), "ArrowDown");
  expect(isOpen("file")).toBe(true);
  press(document.activeElement as Element, "ArrowRight");
  expect(enter).toHaveBeenCalledTimes(1);
  expect(isOpen("edit")).toBe(true);
  expect(isOpen("file")).toBe(false);
});

test("ArrowDown, Enter and Space on a title open the menu with a mousedown and focus its first item", () => {
  for (const key of ["ArrowDown", "Enter", " "]) {
    const down = vi.fn();
    title("edit").addEventListener("mousedown", down);
    title("edit").focus();
    press(title("edit"), key);
    expect(down).toHaveBeenCalledTimes(1);
    expect(isOpen("edit")).toBe(true);
    const first = menu("edit").querySelector(".md-item, .md-sub");
    expect(document.activeElement).toBe(first);
    press(document.activeElement as Element, "Escape");
    expect(isOpen("edit")).toBe(false);
  }
});

test("items cycle with ArrowDown and ArrowUp, Home and End jump", () => {
  title("edit").focus();
  press(title("edit"), "Enter");
  const rows = [...menu("edit").querySelector(".menu-dropdown")!.children].filter((c) => c.matches(".md-item, .md-sub"));
  expect(rows.length).toBeGreaterThan(2);
  press(document.activeElement as Element, "ArrowDown");
  expect(document.activeElement).toBe(rows[1]);
  press(document.activeElement as Element, "End");
  expect(document.activeElement).toBe(rows[rows.length - 1]);
  press(document.activeElement as Element, "ArrowDown");
  expect(document.activeElement).toBe(rows[0]);
  press(document.activeElement as Element, "ArrowUp");
  expect(document.activeElement).toBe(rows[rows.length - 1]);
  press(document.activeElement as Element, "Home");
  expect(document.activeElement).toBe(rows[0]);
});

test("a sub-menu opens with ArrowRight; Escape closes only that level, then the menu, then focuses the editor", () => {
  title("view").focus();
  press(title("view"), "Enter");
  const sub = menu("view").querySelector<HTMLElement>(".menu-dropdown > .md-sub") as HTMLElement;
  while (document.activeElement !== sub) press(document.activeElement as Element, "ArrowDown");
  press(sub, "ArrowRight");
  expect(sub.classList.contains("va-sub-open")).toBe(true);
  expect(sub.contains(document.activeElement)).toBe(true);
  expect(document.activeElement).not.toBe(sub);

  press(document.activeElement as Element, "Escape");
  expect(sub.classList.contains("va-sub-open")).toBe(false);
  expect(isOpen("view")).toBe(true);
  expect(document.activeElement).toBe(sub);

  press(sub, "ArrowRight");
  press(document.activeElement as Element, "ArrowLeft");
  expect(sub.classList.contains("va-sub-open")).toBe(false);
  expect(isOpen("view")).toBe(true);
  expect(document.activeElement).toBe(sub);

  press(sub, "Escape");
  expect(isOpen("view")).toBe(false);
  expect(document.activeElement).toBe(title("view"));
  expect(focusEditor).not.toHaveBeenCalled();

  press(title("view"), "Escape");
  expect(focusEditor).toHaveBeenCalledTimes(1);
});

test("a disabled item takes focus but Enter does not click it; an enabled one is clicked", () => {
  title("edit").focus();
  press(title("edit"), "Enter");
  const rows = [...menu("edit").querySelectorAll<HTMLElement>(".menu-dropdown > .md-item[data-cmd]")];
  const off = rows[0];
  const on = rows[1];
  off.classList.add("disabled");
  on.classList.remove("disabled");
  const clicks: string[] = [];
  off.addEventListener("click", () => clicks.push("off"));
  on.addEventListener("click", () => clicks.push("on"));
  off.focus();
  press(off, "Enter");
  press(off, " ");
  expect(clicks).toEqual([]);
  expect(document.activeElement).toBe(off);
  on.focus();
  press(on, "Enter");
  expect(clicks).toEqual(["on"]);
  expect(isOpen("edit")).toBe(false);
});

test("a hidden tab is skipped from the title ring and shown ones are visited", () => {
  menus.update({ ...CTX, inTable: true });
  title("tool").focus();
  press(title("tool"), "ArrowRight");
  expect(document.activeElement).toBe(title("table"));
  press(title("table"), "ArrowRight");
  expect(document.activeElement).toBe(title("file"));
});

test("disabledReason follows the order unsupported, form mode, own, no document, else", () => {
  expect(disabledReason("x:y", { registered: false, ctx: CTX, ownReason: null })).toBe("이 버전에서는 지원하지 않습니다");
  expect(disabledReason("table:create", { registered: true, ctx: { ...CTX, isFormMode: true }, ownReason: null })).toBe("양식 모드에서는 쓸 수 없습니다");
  expect(disabledReason("ext:va-save", { registered: true, ctx: CTX, ownReason: "저장하는 중입니다" })).toBe("저장하는 중입니다");
  expect(disabledReason("table:create", { registered: true, ctx: { ...CTX, hasDocument: false }, ownReason: null })).toBe("문서를 먼저 여세요");
  expect(disabledReason("table:split", { registered: true, ctx: CTX, ownReason: null })).toBe("지금 위치에서는 쓸 수 없습니다");
});

test("installMenuState marks gray items when a menu opens and clears them when they are enabled again", async () => {
  document.body.innerHTML = studioMenuBarHtml();
  arrangeMenus(document);
  const grayed = new Set(["file:open", "file:print-to-pdf"]);
  fakeMenuBar((cmd) => grayed.has(cmd));
  const off = installMenuState(document, (id) => `why ${id}`);
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const open = item("file:open");
  const vendorTitled = item("file:print-to-pdf");
  const vendorTitle = vendorTitled.getAttribute("title");
  expect(vendorTitle).toBeTruthy();

  title("file").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  await settle();
  expect(open.getAttribute("aria-disabled")).toBe("true");
  expect(open.getAttribute("title")).toBe("why file:open");
  expect(vendorTitled.getAttribute("title")).toBe("why file:print-to-pdf");
  expect(item("file:save").getAttribute("aria-disabled")).toBeNull();

  title("file").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  grayed.clear();
  grayed.add("file:save");
  title("file").dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));
  await settle();
  expect(open.getAttribute("aria-disabled")).toBeNull();
  expect(open.hasAttribute("title")).toBe(false);
  expect(item("file:save").getAttribute("title")).toBe("why file:save");
  expect(vendorTitled.getAttribute("title")).toBe(vendorTitle);
  off();
});

// --- keys.ts and menu-keys.ts together, installed in the order index.ts does: keys first ---

/** Replaces the beforeEach menu keys with the pair as production installs them. */
function installBoth() {
  keys.dispose();
  const automation = fakeAutomation();
  const offKeys = installKeys(window, { automation, handler: () => null });
  keys = installMenuKeys(document, focusEditor as () => void);
  return { automation, offKeys };
}
const ids = (a: ReturnType<typeof fakeAutomation>) => a.calls.map((c) => c[0]);

test("ctrl+n in the keyboard menu does not start a chord", () => {
  const { automation, offKeys } = installBoth();
  title("file").focus();
  press(title("file"), "n", { code: "KeyN", ctrlKey: true });
  press(title("file"), "t", { code: "KeyT" });
  expect(ids(automation)).toEqual([]);
  offKeys();
});

test("an edit key in the keyboard menu is left to the menu", () => {
  const { automation, offKeys } = installBoth();
  title("file").focus();
  const e = press(title("file"), "C", { code: "KeyC", ctrlKey: true, shiftKey: true });
  expect(ids(automation)).toEqual([]);
  expect(e.defaultPrevented).toBe(false);
  offKeys();
});

test("esc after alt+v in the keyboard menu only cancels the save", () => {
  vi.useFakeTimers();
  const { automation, offKeys } = installBoth();
  title("file").focus();
  press(title("file"), "ArrowDown");
  expect(isOpen("file")).toBe(true);
  const row = document.activeElement as Element;
  press(row, "v", { code: "KeyV", altKey: true });
  press(row, "Escape");
  vi.runAllTimers();
  expect(ids(automation)).toEqual([]);
  expect(isOpen("file")).toBe(true);
  offKeys();
  vi.useRealTimers();
});
