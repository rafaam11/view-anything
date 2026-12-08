// Keyboard navigation of the studio's menu bar (design spec §5, 메뉴 키보드 탐색). Menus are opened
// and closed only by sending the MenuBar the events it listens to (a title's mousedown and
// mouseenter, an item's click), so its open state and its enabled/disabled refresh stay in step.
// Listeners are on the window in the capture phase, as keys.ts: a handled key does not reach the
// MenuBar's own document listener (its Escape would close every level at once).

const ROW = ".md-item, .md-sub";
const SUB_OPEN = "va-sub-open";
const MENU_KEYS = new Set(["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End", "Enter", " ", "Escape"]);

export interface MenuKeys {
  focusFirst(): void;
  dispose(): void;
}

export function installMenuKeys(doc: Document, focusEditor: () => void): MenuKeys {
  const win = doc.defaultView as Window & typeof globalThis;
  const bar = doc.querySelector<HTMLElement>("#menu-bar");
  if (!bar) return { focusFirst() {}, dispose() {} };

  const titlesOf = (): HTMLElement[] =>
    [...bar.querySelectorAll<HTMLElement>(".menu-item")]
      .filter((m) => !m.hidden)
      .map((m) => m.querySelector<HTMLElement>(".menu-title"))
      .filter((t): t is HTMLElement => t !== null);
  const menuOf = (el: Element) => el.closest<HTMLElement>(".menu-item");
  const rowsOf = (container: Element): HTMLElement[] => [...container.children].filter((c): c is HTMLElement => c.matches(ROW));
  const openMenu = () => bar.querySelector<HTMLElement>(".menu-item.open");
  const focusRow = (row: HTMLElement | undefined) => {
    if (!row) return;
    row.tabIndex = -1;
    row.focus();
  };
  const clearSubs = () => {
    for (const sub of bar.querySelectorAll(`.${SUB_OPEN}`)) sub.classList.remove(SUB_OPEN);
  };

  /** Sets roles and tabindex; runs at install and whenever a menu opens (dynamic items). */
  const decorate = (root: ParentNode) => {
    for (const dd of root.querySelectorAll(".menu-dropdown, .md-sub-panel")) dd.setAttribute("role", "menu");
    for (const sep of root.querySelectorAll(".md-sep")) sep.setAttribute("role", "separator");
    for (const row of root.querySelectorAll<HTMLElement>(ROW)) {
      if (!row.hasAttribute("role")) row.setAttribute("role", "menuitem");
      if (row.matches(".md-sub")) row.setAttribute("aria-haspopup", "menu");
      row.tabIndex = -1;
    }
  };
  bar.setAttribute("role", "menubar");
  const titles = bar.querySelectorAll<HTMLElement>(".menu-title");
  titles.forEach((t, i) => {
    t.setAttribute("role", "menuitem");
    t.setAttribute("aria-haspopup", "menu");
    t.setAttribute("aria-expanded", "false");
    t.tabIndex = i === 0 ? 0 : -1;
  });
  decorate(bar);

  const onFocusIn = (e: Event) => {
    const t = (e.target as Element).closest<HTMLElement>(".menu-title");
    if (!t) return;
    for (const other of bar.querySelectorAll<HTMLElement>(".menu-title")) other.tabIndex = other === t ? 0 : -1;
  };
  bar.addEventListener("focusin", onFocusIn);

  const observer = new win.MutationObserver((records) => {
    for (const r of records) {
      const target = r.target as Element;
      if (!target.classList.contains("menu-item")) continue;
      const isOpen = target.classList.contains("open");
      target.querySelector(".menu-title")?.setAttribute("aria-expanded", String(isOpen));
      if (isOpen) decorate(target);
      else for (const sub of target.querySelectorAll(`.${SUB_OPEN}`)) sub.classList.remove(SUB_OPEN);
    }
  });
  observer.observe(bar, { attributes: true, attributeFilter: ["class"], subtree: true });

  const mouse = (el: Element, type: "mousedown" | "mouseenter") =>
    el.dispatchEvent(new win.MouseEvent(type, { bubbles: type === "mousedown", cancelable: true }));

  /** Opens `menu` the way the mouse does: mouseenter switches an open menu, mousedown opens from none. */
  const show = (menu: HTMLElement): void => {
    const title = menu.querySelector<HTMLElement>(".menu-title");
    if (!title) return;
    const current = openMenu();
    if (current === menu) return;
    clearSubs();
    mouse(title, current ? "mouseenter" : "mousedown");
  };
  const hide = (menu: HTMLElement): void => {
    if (!menu.classList.contains("open")) return;
    const title = menu.querySelector<HTMLElement>(".menu-title");
    if (title) mouse(title, "mousedown");
    clearSubs();
  };
  const openSub = (sub: HTMLElement): void => {
    if (sub.classList.contains("disabled")) return;
    const panel = sub.querySelector<HTMLElement>(":scope > .md-sub-panel");
    if (!panel) return;
    sub.classList.add(SUB_OPEN);
    decorate(panel);
    focusRow(rowsOf(panel)[0]);
  };
  const closeSub = (sub: HTMLElement): void => {
    sub.classList.remove(SUB_OPEN);
    focusRow(sub);
  };

  const step = (title: HTMLElement, delta: number): void => {
    const all = titlesOf();
    const i = all.indexOf(title);
    const next = all[(i + delta + all.length) % all.length];
    if (!next) return;
    const open = openMenu() !== null;
    const menu = menuOf(next);
    if (open && menu) {
      show(menu);
      focusRow(rowsOf(menu.querySelector(".menu-dropdown") ?? menu)[0]);
    } else next.focus();
  };

  const onTitleKey = (e: KeyboardEvent, title: HTMLElement): void => {
    const menu = menuOf(title);
    if (!menu) return;
    switch (e.key) {
      case "ArrowRight":
        step(title, 1);
        break;
      case "ArrowLeft":
        step(title, -1);
        break;
      case "ArrowDown":
      case "Enter":
      case " ":
        show(menu);
        focusRow(rowsOf(menu.querySelector(".menu-dropdown") ?? menu)[0]);
        break;
      case "Escape":
        if (menu.classList.contains("open")) hide(menu);
        else focusEditor();
    }
  };

  const onRowKey = (e: KeyboardEvent, row: HTMLElement): void => {
    const container = row.parentElement as HTMLElement;
    const inPanel = container.classList.contains("md-sub-panel");
    const owner = inPanel ? (container.parentElement as HTMLElement) : null;
    const menu = menuOf(row);
    const title = menu?.querySelector<HTMLElement>(".menu-title") ?? null;
    const rows = rowsOf(container);
    const at = rows.indexOf(row);
    switch (e.key) {
      case "ArrowDown":
        focusRow(rows[(at + 1) % rows.length]);
        break;
      case "ArrowUp":
        focusRow(rows[(at - 1 + rows.length) % rows.length]);
        break;
      case "Home":
        focusRow(rows[0]);
        break;
      case "End":
        focusRow(rows[rows.length - 1]);
        break;
      case "ArrowRight":
        if (row.matches(".md-sub")) openSub(row);
        else if (!inPanel && title) step(title, 1);
        break;
      case "ArrowLeft":
        if (owner) closeSub(owner);
        else if (title) step(title, -1);
        break;
      case "Escape":
        if (owner) {
          closeSub(owner);
          break;
        }
        if (menu) hide(menu);
        title?.focus();
        break;
      case "Enter":
      case " ":
        if (row.matches(".md-sub")) {
          openSub(row);
          break;
        }
        if (row.classList.contains("disabled")) break;
        row.click();
        // A command that opened a dialog or moved the focus keeps it; else the document gets it back.
        if (bar.contains(doc.activeElement)) focusEditor();
    }
  };

  /** True from an Alt keydown until any other key or mouse press: then its keyup is Alt pressed alone. */
  let altArmed = false;
  const modalOpen = () => doc.querySelector(".modal-overlay") !== null;

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.key !== "Alt") altArmed = false;
    else if (!e.repeat) altArmed = !modalOpen();
    if (e.key === "F10" && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && !modalOpen()) {
      e.preventDefault();
      e.stopPropagation();
      focusFirst();
      return;
    }
    // keys.ts runs first (same target, same phase) and has taken this key: it does one thing only.
    if (e.defaultPrevented) return;
    if (e.ctrlKey || e.altKey || e.metaKey || !MENU_KEYS.has(e.key)) return;
    const target = e.target instanceof win.Element ? e.target : null;
    if (!target || !bar.contains(target)) return;
    const el = target.closest<HTMLElement>(`.menu-title, ${ROW}`);
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    if (el.matches(".menu-title")) onTitleKey(e, el);
    else onRowKey(e, el);
  };

  const onKeyUp = (e: KeyboardEvent): void => {
    if (e.key !== "Alt") return;
    const alone = altArmed;
    altArmed = false;
    if (!alone) return;
    e.preventDefault();
    focusFirst();
  };
  const onMouseDown = () => {
    altArmed = false;
  };
  // Alt+Tab away: the Alt keyup then goes to another window, and the one after the return is not "alone".
  const onBlur = () => {
    altArmed = false;
  };
  const onHidden = () => {
    if (doc.hidden) altArmed = false;
  };

  function focusFirst(): void {
    titlesOf()[0]?.focus();
  }

  win.addEventListener("keydown", onKeyDown, true);
  win.addEventListener("keyup", onKeyUp, true);
  win.addEventListener("mousedown", onMouseDown, true);
  win.addEventListener("blur", onBlur);
  doc.addEventListener("visibilitychange", onHidden);
  return {
    focusFirst,
    dispose() {
      win.removeEventListener("keydown", onKeyDown, true);
      win.removeEventListener("keyup", onKeyUp, true);
      win.removeEventListener("mousedown", onMouseDown, true);
      win.removeEventListener("blur", onBlur);
      doc.removeEventListener("visibilitychange", onHidden);
      bar.removeEventListener("focusin", onFocusIn);
      observer.disconnect();
    },
  };
}
