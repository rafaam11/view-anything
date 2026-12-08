// HWP 2024 menu layout (design spec §5, 메뉴). Runs once from installVa, before the studio's MenuBar
// reads the menu DOM (vendor patch 03), so the MenuBar binds the rearranged menus.
import { HWP_CAPTION, HWP_TAB_PICTURE, HWP_TAB_REVIEW } from "../../../ui/strings";
import type { EditorContextLike } from "./contract";
import "./studio-ext.css";

/**
 * Commands the studio's embed profile removes from the DOM before installVa runs
 * (EMBED_HIDDEN_EDIT_COMMAND_IDS in vendor/rhwp/rhwp-studio/src/ui/chrome-mode.ts): moved when
 * present, skipped when absent. Every other item arrangeMenus moves is required.
 */
const EMBED_REMOVED = new Set(["edit:compare-documents"]);

export interface Menus {
  update(ctx: EditorContextLike): void;
}

function missing(selector: string): Error {
  return new Error(`hwp menu item not found: ${selector}`);
}

function need<T extends Element>(found: T | null, selector: string): T {
  if (!found) throw missing(selector);
  return found;
}

function newElement(doc: Document, className: string, tag = "div"): HTMLElement {
  const el = doc.createElement(tag);
  el.className = className;
  return el;
}

/** A menu-bar entry with an empty dropdown, built like the static ones. */
function newMenu(doc: Document, name: string, title: string, tab?: string): HTMLElement {
  const menu = newElement(doc, tab ? `menu-item va-tab ${tab}` : "menu-item");
  menu.dataset.menu = name;
  const titleEl = newElement(doc, "menu-title", "span");
  titleEl.textContent = title;
  menu.append(titleEl, newElement(doc, "menu-dropdown"));
  return menu;
}

/** Removes separators at either end of a dropdown and repeated ones. */
function tidySeparators(dropdown: Element): void {
  let previousIsSeparator = true;
  for (const child of [...dropdown.children]) {
    const isSeparator = child.classList.contains("md-sep");
    if (isSeparator && previousIsSeparator) child.remove();
    else previousIsSeparator = isSeparator;
  }
  const last = dropdown.lastElementChild;
  if (last?.classList.contains("md-sep")) last.remove();
}

export function arrangeMenus(doc: Document): Menus {
  const bar = need(doc.querySelector("#menu-bar"), "#menu-bar");
  const menuOf = (name: string) => need(bar.querySelector<HTMLElement>(`.menu-item[data-menu="${name}"]`), `.menu-item[data-menu="${name}"]`);
  const dropdownOf = (menu: Element) => need(menu.querySelector<HTMLElement>(".menu-dropdown"), ".menu-dropdown");
  const itemOf = (cmd: string): HTMLElement | null => bar.querySelector<HTMLElement>(`.menu-dropdown [data-cmd="${cmd}"]`);
  const required = (cmd: string): HTMLElement => need(itemOf(cmd), `[data-cmd="${cmd}"]`);
  const subOf = (cmd: string): HTMLElement => need(required(cmd).closest<HTMLElement>(".md-sub"), `.md-sub [data-cmd="${cmd}"]`);

  const tool = menuOf("tool");
  const table = menuOf("table");
  const insert = dropdownOf(menuOf("insert"));

  // 검토: 문서 비교와 문서 이력 관리 (편집에서 옮김).
  const review = newMenu(doc, "review", HWP_TAB_REVIEW);
  const reviewDropdown = dropdownOf(review);
  for (const cmd of ["edit:compare-documents", "edit:document-history"]) {
    const item = EMBED_REMOVED.has(cmd) ? itemOf(cmd) : required(cmd);
    if (item) reviewDropdown.append(item);
  }
  tool.before(review);

  // 입력: 표 만들기가 맨 앞.
  insert.prepend(required("table:create"));

  // 입력: 캡션 위치 9개 하위 메뉴가 "캡션 넣기" 항목 하나로. The clone keeps the sibling's markup;
  // data-i18n goes so the studio's translation pass does not put the old label back.
  const captionSub = subOf("insert:caption-top");
  const caption = required("insert:equation").cloneNode(true) as HTMLElement;
  caption.dataset.cmd = "ext:va-caption";
  caption.classList.remove("disabled");
  const label = need(caption.querySelector<HTMLElement>(".md-label"), ".md-label");
  label.removeAttribute("data-i18n");
  label.textContent = HWP_CAPTION;
  need(caption.querySelector(".md-shortcut"), ".md-shortcut").textContent = "Ctrl+N,C";
  captionSub.replaceWith(caption);

  // 그림 탭: 회전·대칭 4개(입력에서), 개체 속성(서식에서), 삭제(입력에서).
  const picture = newMenu(doc, "picture", HWP_TAB_PICTURE, "va-tab-picture");
  const pictureDropdown = dropdownOf(picture);
  const rotateSub = subOf("insert:rotate-cw");
  const pictureItems = ["insert:rotate-cw", "insert:rotate-ccw", "insert:flip-horz", "insert:flip-vert", "format:object-properties", "insert:picture-delete"].map(required);
  pictureDropdown.append(
    ...pictureItems.slice(0, 2),
    newElement(doc, "md-sep"),
    ...pictureItems.slice(2, 4),
    newElement(doc, "md-sep"),
    ...pictureItems.slice(4),
  );
  rotateSub.remove();

  // 표 탭: upstream의 표 메뉴를 도구 뒤로. 그림 탭이 그 뒤.
  table.classList.add("va-tab", "va-tab-table");
  tool.after(table);
  table.after(picture);

  for (const dropdown of bar.querySelectorAll(".menu-dropdown")) tidySeparators(dropdown);

  const setVisible = (menu: HTMLElement, visible: boolean): boolean => {
    const closes = !visible && !menu.hidden && menu.classList.contains("open");
    menu.hidden = !visible;
    return closes;
  };
  const update = (ctx: EditorContextLike): void => {
    const tableTab = setVisible(table, ctx.inTable || ctx.inCellSelectionMode || ctx.inTableObjectSelection);
    const pictureTab = setVisible(picture, ctx.inPictureObjectSelection);
    // The MenuBar closes its open menu on a mousedown outside the bar.
    if (tableTab || pictureTab) doc.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
  };
  table.hidden = true;
  picture.hidden = true;
  return { update };
}
