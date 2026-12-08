// HWP/HWPX viewer. The engine (rhwp wasm) runs in a worker that holds the document; the read view
// lays out a placeholder per page from the sizes the engine reports, asks for the pages near the
// reading position one at a time, and keeps only a few of them in the DOM. 편집 swaps the read view
// for edit mode (the studio in a frame), loaded only when asked for; leaving it brings the read view back.
import "../office.css";
import { platform } from "../../platform";
import type { Viewer } from "../../registry";
import { documentBar } from "../../ui/chrome";
import { showDialog } from "../../ui/dialog";
import { textButton } from "../../ui/icons";
import {
  DISCARD_CLOSE, errorMessage, HWP_DISCARD_EDIT, HWP_DRAFT_DISCARD, HWP_DRAFT_FOUND, HWP_EDIT, HWP_EDIT_FAILED, HWP_EDIT_LOAD_FAILED, HWP_EDIT_TITLE,
  HWP_RECOVER,
} from "../../ui/strings";
import { toast } from "../../ui/toast";
import { registerUpdateGuard } from "../../update/guard";
import { followLink } from "../links";
import { officeStatusBar, type ZoomAnchor } from "../zoom";
import type { EditSession } from "./edit/edit-mode";
import { sha256Hex } from "./edit/hash";
import { draftBanner, draftTime, type FoundDraft, findDraft, forgetDraft, hasDraft, heldDraftIds, idbDraftStore, pruneDrafts } from "./edit/recovery";
import { checkHwpBytes } from "./guard";
import { openInWorker } from "./open-worker";
import type { FromWorker, PageSize, TextRun, ToWorker } from "./protocol";
import { sanitizePageSvg } from "./sanitize";
import { layoutPages, PADDING, pageAt, pagesIn, plan } from "./schedule";
import { copiedText, paragraphRange, selectionGuard, textLayer, wholeDocument } from "./text-layer";

export { failureMessage, openInWorker } from "./open-worker";

const MAX_BYTES = 100 * 1024 * 1024;
/** How long a close waits for the session's drafts to go; a row left behind is never offered. */
const DRAFT_DELETE_MS = 1000;

/** Waits for `work`, but no longer than `ms`. */
async function settleWithin(work: Promise<unknown>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([work.catch(() => {}), new Promise<void>(resolve => { timer = setTimeout(resolve, ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

export const PAGE_FAILED = "이 페이지를 표시하지 못했습니다.";
export const ENGINE_STOPPED = "문서 엔진이 멈춰 남은 페이지를 표시할 수 없습니다. 파일을 다시 열어 주세요.";
export const COPY_STOPPED = "문서 엔진이 멈춰 문서 전체를 복사할 수 없습니다. 파일을 다시 열어 주세요.";
export const COPY_EMPTY = "문서에 복사할 텍스트가 없습니다.";
export const COPIED_ALL = "문서 전체 텍스트를 복사했습니다";

const report = (message: string) => { void platform.alert(message).catch(() => {}); };

/**
 * The read view of a document open in `worker`: banner, pages and status bar, appended to `root`.
 * `dispose` lets go of the window and document listeners, the worker and the frames asked for; the
 * elements stay for the caller to take out.
 */
export function readView(root: HTMLElement, _bytes: ArrayBufferLike, sizes: PageSize[], worker: Worker): { dispose(): void } {
  const ac = new AbortController();
  const { signal } = ac;
  let disposed = false;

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
  root.append(banner, body, status.element);

  /** Rendered pages, failed pages, the one being rendered, and the pages wanted at the last update. */
  const live = new Set<number>();
  const failed = new Set<number>();
  let pending: number | null = null;
  let target = new Set<number>();
  let stopped = false;
  /** A copy of the whole document waiting for the worker's text. */
  let copying = false;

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
    if (disposed) return;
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
   * (the top stays the top) and the horizontal centre. The status bar's keys outlive the view.
   */
  const zoomTo = (next: number, anchor?: ZoomAnchor) => {
    if (disposed) return;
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
  window.addEventListener("unload", () => worker.terminate(), { once: true, signal });

  scroll.addEventListener("click", e => followLink(e, pages), { signal });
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
  }, { signal });
  // Ctrl+A selects the document, not the menus and status bar around it. A text box keeps its own.
  window.addEventListener("keydown", e => {
    if (!e.ctrlKey || e.shiftKey || e.altKey || e.key.toLowerCase() !== "a" || document.querySelector("dialog[open]")) return;
    if ((e.target as Element | null)?.closest?.("input:not([type=range]), textarea, [contenteditable=true]")) return;
    e.preventDefault();
    document.getSelection()?.selectAllChildren(pages);
  }, { signal });
  pages.addEventListener("mousedown", e => {
    const span = e.button === 0 && e.detail >= 3 ? (e.target as Element | null)?.closest?.(".hwp-text > span") : null;
    if (!span) return;
    e.preventDefault();
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(paragraphRange(span));
  }, { signal });
  let frame = 0;
  const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
  scroll.addEventListener("scroll", later, { passive: true, signal });
  const guard = selectionGuard(pages);
  pages.addEventListener("pointerdown", e => guard.down(e), { signal });
  document.addEventListener("pointerup", () => guard.up(), { signal });
  window.addEventListener("blur", () => guard.up(), { signal });
  document.addEventListener("selectionchange", () => {
    guard.change(document.getSelection());
    // A selection that ends keeps no page; ones it left behind can go.
    later();
  }, { signal });
  let resize = 0;
  window.addEventListener("resize", () => {
    cancelAnimationFrame(resize);
    resize = requestAnimationFrame(() => { status.zoom.refit(); update(); });
  }, { signal });
  status.zoom.fit();
  scroll.focus({ preventScroll: true });

  return {
    dispose() {
      if (disposed) return;
      disposed = true;
      ac.abort();
      worker.terminate();
      cancelAnimationFrame(frame);
      cancelAnimationFrame(resize);
    },
  };
}

const viewer: Viewer = {
  async mount(el, path) {
    if (await platform.fileSize(path) > MAX_BYTES) throw new Error("한글 파일이 100 MiB를 초과합니다.");
    const read = await platform.readFileRaw(path);
    /** HWP 3 until edit mode saves it under another name. */
    let format = checkHwpBytes(new Uint8Array(read));
    /** The document as opened: edit mode starts from it, and the read view comes back with it. */
    let current: { path: string; name: string; bytes: Uint8Array } = { path, name: path.split(/[\\/]/).pop() ?? path, bytes: new Uint8Array(read.slice(0)) };
    const { worker, sizes } = await openInWorker(read);

    const root = document.createElement("div"); root.className = "office-root hwp-root va-viewer"; root.dataset.office = "hwp";
    const bar = document.createElement("header");
    const edit = textButton(HWP_EDIT, "secondary", { title: HWP_EDIT_TITLE });
    documentBar(bar, { toggle: edit });
    root.append(bar); el.replaceChildren(root);
    let view: { dispose(): void } | null = readView(root, current.bytes.buffer, sizes, worker);

    let session: EditSession | null = null;
    let entering = false;
    let approved = false;
    const dirty = () => session?.dirty ?? false;

    // A draft edit mode left unsaved for this file: offered in a banner and before 편집.
    const drafts = idbDraftStore();
    let found: FoundDraft | null = null;
    let notice: HTMLElement | null = null;
    let asking = false;
    const showNotice = () => {
      notice?.remove(); notice = null;
      if (!found || session) return;
      const f = found;
      notice = draftBanner(f, {
        recover: () => { void enter(f); },
        // The draft is the only copy of those edits: asked first, 취소 the safe answer.
        discard: () => {
          platform.confirmDiscard(HWP_DRAFT_DISCARD)
            .then(ok => ok ? dropFound() : undefined)
            .catch(e => report(errorMessage(e)));
        },
      });
      bar.after(notice);
    };
    const dropFound = async () => {
      const f = found;
      found = null;
      notice?.remove(); notice = null;
      if (!f) return;
      forgetDraft(localStorage, f.entry.draftId);
      await drafts.delete(f.entry.draftId).catch(() => {});
    };

    /** Bumped by every return to the read view and by 편집: a return that no longer holds the latest value was overtaken. */
    let turn = 0;
    /** Back from edit mode, or after it failed to start: the read view of the current bytes. */
    const backToRead = async () => {
      const mine = ++turn;
      bar.hidden = false;
      void platform.setWindowTitle(current.name).catch(() => {});
      try {
        const opened = await openInWorker(current.bytes.slice().buffer);
        // 편집 or a newer return came first: the root is theirs now.
        if (mine !== turn) { opened.worker.terminate(); return; }
        view = readView(root, current.bytes.buffer, opened.sizes, opened.worker);
      } catch (e) {
        if (mine !== turn) return;
        report(errorMessage(e));
      }
      showNotice();
    };
    const enter = async (recover?: FoundDraft) => {
      if (entering || session) return;
      entering = true;
      turn++;
      view?.dispose(); view = null;
      root.replaceChildren(bar); bar.hidden = true;
      let mode: typeof import("./edit/edit-mode") | null = null;
      try {
        mode = await import("./edit/edit-mode");
        session = await mode.enterEdit(root, {
          ...current, format, recover, drafts,
          onExit: next => {
            session = null;
            format = next.format;
            current = { path: next.path, name: next.name, bytes: next.bytes };
            void backToRead();
          },
        });
        // The draft is the session's now, or the session will make its own.
        found = null;
      } catch (e) {
        // Once loaded, edit mode words the studio's errors in Korean (their English detail is logged).
        if (!mode) console.error(e);
        report(`${HWP_EDIT_FAILED} ${mode ? mode.studioErrorMessage(e) : HWP_EDIT_LOAD_FAILED}`);
        await backToRead();
      } finally {
        entering = false;
      }
    };
    /** 편집: with a draft, asks first whether to recover it, discard it, or stay. */
    const editClicked = async () => {
      if (asking || entering || session) return;
      const f = found;
      if (!f) return enter();
      asking = true;
      let answer: "recover" | "discard" | "cancel";
      try {
        answer = await showDialog({
          message: HWP_DRAFT_FOUND(draftTime(f.record.savedAt), f.changed),
          kind: "warning",
          buttons: [
            { label: HWP_RECOVER, value: "recover", variant: "primary" },
            { label: HWP_DISCARD_EDIT, value: "discard", variant: "danger" },
            { label: "취소", value: "cancel" },
          ],
          defaultValue: "cancel",
          cancelValue: "cancel",
        });
      } finally {
        asking = false;
      }
      if (answer === "recover") await enter(f);
      else if (answer === "discard") {
        await dropFound();
        await enter();
      }
    };
    edit.addEventListener("click", () => { editClicked().catch(e => report(errorMessage(e))); });
    // In the background: the read view does not wait for the draft store.
    void (async () => {
      try {
        await pruneDrafts(localStorage, drafts, Date.now());
        // Drafts are recorded under the file's real path, however this window was given it.
        const key = await platform.canonicalPath(path);
        if (!hasDraft(localStorage, key)) return;
        const f = await findDraft(localStorage, drafts, key, await sha256Hex(current.bytes), Date.now(), await heldDraftIds());
        if (!f || session || entering || current.path !== path) return;
        found = f;
        showNotice();
      } catch {
        // No draft is offered.
      }
    })();

    window.addEventListener("beforeunload", e => { if (!approved && dirty()) e.preventDefault(); });
    registerUpdateGuard(dirty, value => { approved = value; });
    await platform.onCloseRequested(async () => {
      if (!approved && dirty() && !await platform.confirmDiscard(DISCARD_CLOSE, "닫기")) return false;
      // The studio asks its own unload question in the frame's window, so the frame goes first.
      const s = session;
      s?.dispose();
      // 닫기 discards the session's drafts; an update restart keeps them for the next start.
      if (s && !approved) await settleWithin(s.discardDrafts(), DRAFT_DELETE_MS);
      return true;
    });
  },
};
export default viewer;
