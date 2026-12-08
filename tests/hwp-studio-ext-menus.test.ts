// @vitest-environment happy-dom
import { beforeEach, expect, test, vi } from "vitest";
import type { EditorContextLike } from "../src/office/hwp/studio-ext/contract";
import { arrangeMenus } from "../src/office/hwp/studio-ext/menus";
import { HWP_CAPTION } from "../src/ui/strings";
import { studioMenuBarHtml } from "./studio-fakes";

const NONE: EditorContextLike = {
  hasDocument: true,
  inTable: false,
  inCellSelectionMode: false,
  inTableObjectSelection: false,
  inPictureObjectSelection: false,
  isFormMode: false,
};

function load(html = studioMenuBarHtml()): void {
  document.body.innerHTML = html;
}
const menuIds = () => [...document.querySelectorAll("#menu-bar .menu-item")].map((m) => (m as HTMLElement).dataset.menu);
const menu = (id: string) => document.querySelector<HTMLElement>(`.menu-item[data-menu="${id}"]`) as HTMLElement;
const cmds = (id: string) => [...menu(id).querySelectorAll<HTMLElement>(".md-item[data-cmd]")].map((i) => i.dataset.cmd);

beforeEach(() => load());

test("the studio's own markup puts the compare and history items in the edit menu", () => {
  expect(cmds("edit")).toContain("edit:compare-documents");
  expect(menuIds()).toEqual(["file", "edit", "view", "insert", "format", "page", "table", "tool"]);
});

test("menus follow the HWP 2024 order, with 검토 and the 표 and 그림 tabs", () => {
  arrangeMenus(document);
  expect(menuIds()).toEqual(["file", "edit", "view", "insert", "format", "page", "review", "tool", "table", "picture"]);
  expect(cmds("review")).toEqual(["edit:compare-documents", "edit:document-history"]);
  expect(cmds("edit")).not.toContain("edit:compare-documents");
  expect(cmds("edit")).not.toContain("edit:document-history");
  expect(cmds("table")).not.toContain("table:create");
  expect(cmds("format")).not.toContain("format:object-properties");
});

test("입력 starts with 표 만들기 and has one 캡션 넣기 in place of the nine positions", () => {
  arrangeMenus(document);
  expect(cmds("insert")[0]).toBe("table:create");
  expect(cmds("insert")).toContain("ext:va-caption");
  expect(cmds("insert").filter((c) => c?.startsWith("insert:caption-"))).toEqual([]);
  expect(document.querySelector('[data-menu="insert"] .md-sub [data-cmd$="caption-toggle"]')).toBeNull();
  const caption = menu("insert").querySelector<HTMLElement>('[data-cmd="ext:va-caption"]') as HTMLElement;
  expect(caption.querySelector(".md-label")?.textContent).toBe(HWP_CAPTION);
  expect(caption.querySelector(".md-label")?.hasAttribute("data-i18n")).toBe(false);
  expect(caption.querySelector(".md-shortcut")?.textContent).toBe("Ctrl+N,C");
  expect(caption.classList.contains("disabled")).toBe(false);
  expect(cmds("insert")).not.toContain("insert:rotate-cw");
});

test("그림 tab holds rotate, flip, object properties and delete", () => {
  arrangeMenus(document);
  expect(cmds("picture")).toEqual([
    "insert:rotate-cw",
    "insert:rotate-ccw",
    "insert:flip-horz",
    "insert:flip-vert",
    "format:object-properties",
    "insert:picture-delete",
  ]);
});

test("no dropdown starts or ends with a separator or repeats one", () => {
  arrangeMenus(document);
  const dropdowns = [...document.querySelectorAll(".menu-dropdown")];
  expect(dropdowns).toHaveLength(10);
  for (const d of dropdowns) {
    const kids = [...d.children];
    expect(kids[0]?.classList.contains("md-sep"), d.parentElement?.getAttribute("data-menu") ?? "").toBe(false);
    expect(kids[kids.length - 1]?.classList.contains("md-sep")).toBe(false);
    kids.forEach((k, i) => {
      if (i > 0) expect(k.classList.contains("md-sep") && kids[i - 1].classList.contains("md-sep")).toBe(false);
    });
  }
});

test("an item the studio does not have is an error naming it", () => {
  load(studioMenuBarHtml().replace(/<div class="md-item[^>]*data-cmd="table:create"[^>]*>.*<\/div>/, ""));
  expect(() => arrangeMenus(document)).toThrow("hwp menu item not found: ");
  load(studioMenuBarHtml().replace(/<div class="md-item[^>]*data-cmd="edit:document-history"[^>]*>.*<\/div>/, ""));
  expect(() => arrangeMenus(document)).toThrow('hwp menu item not found: [data-cmd="edit:document-history"]');
});

test("without 문서 비교, which the embed profile removes, 검토 shows 문서 이력 관리 only", () => {
  document.querySelectorAll('[data-cmd="edit:compare-documents"]').forEach((el) => el.remove());
  expect(() => arrangeMenus(document)).not.toThrow();
  expect(cmds("review")).toEqual(["edit:document-history"]);
  for (const d of document.querySelectorAll(".menu-dropdown")) {
    const kids = [...d.children];
    expect(kids[0]?.classList.contains("md-sep")).toBe(false);
    expect(kids[kids.length - 1]?.classList.contains("md-sep")).toBe(false);
    kids.forEach((k, i) => {
      if (i > 0) expect(k.classList.contains("md-sep") && kids[i - 1].classList.contains("md-sep")).toBe(false);
    });
  }
});

test("the tabs show for the table and picture contexts and hide otherwise", () => {
  const menus = arrangeMenus(document);
  expect(menu("table").hidden).toBe(true);
  expect(menu("picture").hidden).toBe(true);
  expect(menu("review").hidden).toBe(false);

  menus.update({ ...NONE, inTable: true });
  expect(menu("table").hidden).toBe(false);
  expect(menu("picture").hidden).toBe(true);
  menus.update({ ...NONE, inCellSelectionMode: true });
  expect(menu("table").hidden).toBe(false);
  menus.update({ ...NONE, inTableObjectSelection: true });
  expect(menu("table").hidden).toBe(false);
  menus.update({ ...NONE, inPictureObjectSelection: true });
  expect(menu("table").hidden).toBe(true);
  expect(menu("picture").hidden).toBe(false);
  menus.update(NONE);
  expect(menu("picture").hidden).toBe(true);
});

test("a tab that is open when it disappears sends one mousedown to close the menu", () => {
  const menus = arrangeMenus(document);
  const mousedown = vi.fn();
  document.addEventListener("mousedown", mousedown);

  menus.update({ ...NONE, inPictureObjectSelection: true });
  menu("picture").classList.add("open");
  menus.update({ ...NONE, inPictureObjectSelection: true });
  expect(mousedown).not.toHaveBeenCalled();
  menus.update(NONE);
  expect(mousedown).toHaveBeenCalledTimes(1);
  menus.update(NONE);
  expect(mousedown).toHaveBeenCalledTimes(1);

  menu("table").hidden = false;
  menu("table").classList.add("open");
  menus.update(NONE);
  expect(mousedown).toHaveBeenCalledTimes(2);
  document.removeEventListener("mousedown", mousedown);
});
