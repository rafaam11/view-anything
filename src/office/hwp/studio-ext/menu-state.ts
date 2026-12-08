// Why a menu item is gray (design spec §5, 회색 항목의 이유). The studio's MenuBar sets `.disabled`
// when a menu opens; this adds aria-disabled and a title with the reason to those items.
import { HWP_FORM_MODE, HWP_NO_DOCUMENT, HWP_NOT_HERE, HWP_UNSUPPORTED } from "../../../ui/strings";
import type { EditorContextLike } from "./contract";

/** The first reason that fits: unsupported, form mode, the command's own, no document, else. */
export function disabledReason(
  _id: string,
  o: { registered: boolean; ctx: EditorContextLike; ownReason: string | null },
): string {
  if (!o.registered) return HWP_UNSUPPORTED;
  if (o.ctx.isFormMode) return HWP_FORM_MODE;
  if (o.ownReason) return o.ownReason;
  if (!o.ctx.hasDocument) return HWP_NO_DOCUMENT;
  return HWP_NOT_HERE;
}

/**
 * Marks the gray items of a menu as it opens. The MenuBar adds `open` before it refreshes `.disabled`,
 * both synchronously, so this observer's callback sees the final state. Returns the stop function.
 */
export function installMenuState(doc: Document, reason: (id: string) => string): () => void {
  const bar = doc.querySelector("#menu-bar");
  const view = doc.defaultView;
  if (!bar || !view) return () => {};
  /** A title the studio set itself, put back when the item is enabled again. */
  const vendorTitles = new WeakMap<Element, string | null>();

  const mark = (menu: Element): void => {
    for (const el of menu.querySelectorAll<HTMLElement>(".md-item[data-cmd]")) {
      if (el.classList.contains("disabled")) {
        if (!vendorTitles.has(el)) vendorTitles.set(el, el.getAttribute("title"));
        el.setAttribute("aria-disabled", "true");
        el.setAttribute("title", reason(el.dataset.cmd as string));
      } else if (vendorTitles.has(el)) {
        el.removeAttribute("aria-disabled");
        const own = vendorTitles.get(el);
        if (own === null || own === undefined) el.removeAttribute("title");
        else el.setAttribute("title", own);
        vendorTitles.delete(el);
      }
    }
    for (const sub of menu.querySelectorAll(".md-sub")) {
      if (sub.classList.contains("disabled")) sub.setAttribute("aria-disabled", "true");
      else sub.removeAttribute("aria-disabled");
    }
  };

  const observer = new view.MutationObserver((records) => {
    for (const r of records) {
      const target = r.target as Element;
      if (target.classList.contains("menu-item") && target.classList.contains("open")) mark(target);
    }
  });
  observer.observe(bar, { attributes: true, attributeFilter: ["class"], subtree: true });
  return () => observer.disconnect();
}
