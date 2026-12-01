// HWP/HWPX viewer, read-only. The engine (rhwp wasm) runs in a worker that holds the document;
// this side lays out a placeholder per page from the sizes the engine reports, asks for the pages
// near the reading position one at a time, and keeps only a few of them in the DOM.
import "../office.css";
import { platform } from "../../platform";
import type { Viewer } from "../../registry";
import { documentBar } from "../../ui/chrome";
import { errorMessage } from "../../ui/strings";
import { toast } from "../../ui/toast";
import { followLink } from "../links";
import { officeStatusBar, type ZoomAnchor } from "../zoom";
import { checkHwpBytes } from "./guard";
import type { FailureCode, FromWorker, PageSize, TextRun, ToWorker } from "./protocol";
import { sanitizePageSvg } from "./sanitize";
import { layoutPages, PADDING, pageAt, pagesIn, plan } from "./schedule";
import { copiedText, paragraphRange, selectionGuard, textLayer, wholeDocument } from "./text-layer";

const MAX_BYTES = 100 * 1024 * 1024;

const MESSAGES: Partial<Record<FailureCode, string>> = {
  password: "암호로 보호된 한글 문서는 열 수 없습니다.",
  drm: "DRM으로 보호된 한글 문서는 열 수 없습니다.",
  corrupt: "한글 파일이 손상되었거나 올바른 형식이 아닙니다.",
  unsupported: "지원하지 않는 한글 문서 버전입니다.",
};

/** What the reader is told for a failure the worker reports; the engine's own text only as detail. */
export function failureMessage(code: FailureCode, detail: string): string {
  if (code === "engine") return `한글 문서 엔진(wasm)을 불러오지 못했습니다: ${detail}`;
  return MESSAGES[code] ?? `한글 파일을 읽을 수 없습니다: ${detail}`;
}

export const PAGE_FAILED = "이 페이지를 표시하지 못했습니다.";
export const ENGINE_STOPPED = "문서 엔진이 멈춰 남은 페이지를 표시할 수 없습니다. 파일을 다시 열어 주세요.";
export const COPY_STOPPED = "문서 엔진이 멈춰 문서 전체를 복사할 수 없습니다. 파일을 다시 열어 주세요.";
export const COPY_EMPTY = "문서에 복사할 텍스트가 없습니다.";
export const COPIED_ALL = "문서 전체 텍스트를 복사했습니다";

/** Starts the worker and opens the document in it; the worker is terminated when that fails. */
async function openInWorker(bytes: ArrayBuffer): Promise<{ worker: Worker; sizes: PageSize[] }> {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  } catch (e) {
    throw new Error(failureMessage("engine", errorMessage(e)));
  }
  const opened = new Promise<PageSize[]>((resolve, reject) => {
    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      // The engine lays out at least one page even for an empty document.
      if (m.type === "opened" && m.pages.length) resolve(m.pages);
      else if (m.type === "opened") reject(new Error(failureMessage("corrupt", "")));
      else if (m.type === "failed") reject(new Error(failureMessage(m.code, m.detail)));
    };
    worker.onerror = (e: ErrorEvent) => {
      e.preventDefault();
      reject(new Error(failureMessage("read", e.message || "문서 엔진이 멈췄습니다.")));
    };
  });
  worker.postMessage({ type: "open", bytes } satisfies ToWorker, [bytes]);
  try {
    return { worker, sizes: await opened };
  } catch (e) {
    worker.terminate();
    throw e;
  }
}

const viewer: Viewer = {
  async mount(el, path) {
    if (await platform.fileSize(path) > MAX_BYTES) throw new Error("한글 파일이 100 MiB를 초과합니다.");
    const bytes = await platform.readFileRaw(path);
    checkHwpBytes(new Uint8Array(bytes));
    const { worker, sizes } = await openInWorker(bytes);

    const root = document.createElement("div"); root.className = "office-root hwp-root va-viewer"; root.dataset.office = "hwp";
    const bar = document.createElement("header");
    const banner = document.createElement("div"); banner.className = "va-banner"; banner.dataset.kind = "warning"; banner.hidden = true;
    const body = document.createElement("div"); body.className = "office-body";
    const scroll = document.createElement("div"); scroll.className = "hwp-scroll"; scroll.tabIndex = 0;
    const pages = document.createElement("div"); pages.className = "hwp-pages";
    const pageEls = sizes.map((size, i) => {
      const page = document.createElement("div"); page.className = "hwp-page"; page.dataset.page = String(i);
      page.style.width = `${size.width}px`; page.style.height = `${size.height}px`;
      return page;
    });
    pages.append(...pageEls); scroll.append(pages); body.append(scroll);
    const tops = layoutPages(sizes);
    const widest = Math.max(...sizes.map(s => s.width));

    let scale = 1;
    const status = officeStatusBar(scroll, (next, anchor) => zoomTo(next, anchor), () =>
      scroll.clientWidth > 0 ? Math.min(1, scroll.clientWidth / (widest + PADDING * 2)) : null);
    documentBar(bar);
    root.append(bar, banner, body, status.element); el.replaceChildren(root);

    /** Rendered pages, failed pages, the one being rendered, and the pages wanted at the last update. */
    const live = new Set<number>();
    const failed = new Set<number>();
    let pending: number | null = null;
    let target = new Set<number>();
    let stopped = false;
    /** A copy of the whole document waiting for the worker's text. */
    let copying = false;
    const report = (message: string) => { void platform.alert(message).catch(() => {}); };

    const show = (page: number, svg: string, text: TextRun[]) => {
      const drawing = sanitizePageSvg(svg, page);
      if (!drawing) { fail(page); return; }
      pageEls[page].replaceChildren(textLayer(text, page), drawing);
      live.add(page);
    };
    const fail = (page: number) => {
      failed.add(page);
      const note = document.createElement("p"); note.className = "hwp-page-error"; note.textContent = PAGE_FAILED;
      pageEls[page].replaceChildren(note);
    };
    const drop = (page: number) => { pageEls[page].replaceChildren(); live.delete(page); };
    const stop = () => {
      if (stopped) return;
      stopped = true; pending = null;
      worker.terminate();
      banner.textContent = ENGINE_STOPPED; banner.hidden = false;
      if (copying) { copying = false; report(COPY_STOPPED); }
    };
    /**
     * Live pages the selection reaches: dropping one would take the selection with it. The whole
     * document keeps none: its ends are on the pages' container and its copy asks the engine.
     */
    const selected = () => {
      const kept = new Set<number>();
      const selection = document.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed || wholeDocument(selection, pages)) return kept;
      const range = selection.getRangeAt(0);
      for (const page of live) if (range.intersectsNode(pageEls[page])) kept.add(page);
      return kept;
    };

    /** Positions at 100%: the scroll offsets divided by the zoom. */
    const update = () => {
      const top = scroll.scrollTop / scale, height = scroll.clientHeight / scale;
      const current = pageAt(tops, top + height / 3);
      status.info([`${sizes.length}페이지 중 ${current + 1}페이지`, "읽기 전용"]);
      if (stopped) return;
      const next = plan({
        visible: pagesIn(tops, sizes, top, top + height),
        near: pagesIn(tops, sizes, top - height, top + 2 * height),
        current, live, failed, keep: selected(), pending,
      });
      for (const page of next.evict) drop(page);
      target = new Set(next.target);
      if (next.request !== null) {
        pending = next.request;
        worker.postMessage({ type: "render", page: pending } satisfies ToWorker);
      }
    };
    /** Where the pages start across the window at a zoom: centred while they are narrower than it. */
    const inset = (s: number) => Math.max(0, (scroll.clientWidth - (widest + PADDING * 2) * s) / 2);
    /**
     * Keeps the point under the pointer where it is (Ctrl+wheel), or else the point at the top third
     * (the top stays the top) and the horizontal centre.
     */
    const zoomTo = (next: number, anchor?: ZoomAnchor) => {
      const box = anchor ? scroll.getBoundingClientRect() : null;
      const probe = box && anchor ? anchor.y - box.top : scroll.clientHeight / 3;
      const middle = box && anchor ? anchor.x - box.left : scroll.clientWidth / 2;
      const y = (scroll.scrollTop + probe) / scale;
      const x = (scroll.scrollLeft + middle - inset(scale)) / scale;
      const atTop = !anchor && scroll.scrollTop === 0;
      scale = next;
      pages.style.zoom = String(next);
      if (!atTop) scroll.scrollTop = y * next - probe;
      scroll.scrollLeft = x * next + inset(next) - middle;
      update();
    };

    worker.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      if (m.type === "page") {
        if (m.page !== pending) return;
        pending = null;
        // A page scrolled out of reach while it rendered is not put in.
        if (target.has(m.page) && !live.has(m.page)) show(m.page, m.svg, m.text);
        update();
      } else if (m.type === "text" || m.type === "text-failed") {
        if (!copying) return;
        copying = false;
        if (m.type === "text-failed") report(`문서 텍스트를 복사하지 못했습니다: ${m.detail}`);
        else if (!m.text) report(COPY_EMPTY);
        else void platform.copyText(m.text).then(() => toast(COPIED_ALL), e => report(errorMessage(e)));
      } else if (m.type === "failed" && m.page !== undefined) {
        if (m.page !== pending) return;
        pending = null;
        fail(m.page);
        update();
      } else if (m.type === "failed") {
        stop();
      }
    };
    worker.onerror = (e: ErrorEvent) => { e.preventDefault(); stop(); };
    window.addEventListener("unload", () => worker.terminate(), { once: true });

    scroll.addEventListener("click", e => followLink(e, pages));
    /** Only a few pages are in the DOM, so the whole document's text comes from the engine. */
    const copyAll = () => {
      if (stopped) { report(COPY_STOPPED); return; }
      if (copying) return;
      copying = true;
      worker.postMessage({ type: "text" } satisfies ToWorker);
    };
    document.addEventListener("copy", e => {
      const selection = document.getSelection();
      if (wholeDocument(selection, pages)) { e.preventDefault(); copyAll(); return; }
      const text = copiedText(selection, pages);
      if (text === null || !e.clipboardData) return;
      e.clipboardData.setData("text/plain", text);
      e.preventDefault();
    });
    // Ctrl+A selects the document, not the menus and status bar around it. A text box keeps its own.
    window.addEventListener("keydown", e => {
      if (!e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== "a" || document.querySelector("dialog[open]")) return;
      if ((e.target as Element | null)?.closest?.("input:not([type=range]), textarea, [contenteditable=true]")) return;
      e.preventDefault();
      document.getSelection()?.selectAllChildren(pages);
    });
    pages.addEventListener("mousedown", e => {
      const span = e.button === 0 && e.detail >= 3 ? (e.target as Element | null)?.closest?.(".hwp-text > span") : null;
      if (!span) return;
      e.preventDefault();
      const selection = document.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(paragraphRange(span));
    });
    let frame = 0;
    const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    scroll.addEventListener("scroll", later, { passive: true });
    const guard = selectionGuard(pages);
    pages.addEventListener("pointerdown", e => guard.down(e));
    document.addEventListener("pointerup", () => guard.up());
    window.addEventListener("blur", () => guard.up());
    document.addEventListener("selectionchange", () => {
      guard.change(document.getSelection());
      // A selection that ends keeps no page; ones it left behind can go.
      later();
    });
    let resize = 0;
    window.addEventListener("resize", () => {
      cancelAnimationFrame(resize);
      resize = requestAnimationFrame(() => { status.zoom.refit(); update(); });
    });
    status.zoom.fit();
    scroll.focus({ preventScroll: true });
  },
};
export default viewer;
