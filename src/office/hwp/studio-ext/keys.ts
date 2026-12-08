// HWP 2024 keys in the studio frame (design spec §5, 새 단축키). Window capture listeners run
// before the studio's document listeners and its text input, so a key taken here (and the IME's
// composition of it) never reaches the studio. Keys go by e.code: with the Korean IME on, e.key is a
// jamo or "Process".
import { HWP_CAPTION } from "../../../ui/strings";
import type { AutomationLike, EditorContextLike, VaHostHandler } from "./contract";
import { printSupported } from "./host";

/** Ctrl+N, then one of these (Ctrl may still be down; Shift or Alt makes it another key). No time limit. */
export const CHORD: Readonly<Record<string, string>> = Object.freeze({
  KeyT: "table:create",
  KeyI: "insert:image",
  KeyB: "insert:textbox",
  KeyM: "insert:equation",
  KeyC: "ext:va-caption",
  KeyN: "insert:footnote",
  KeyE: "insert:endnote",
  KeyA: "table:split",
  KeyZ: "table:attach",
});
const CHORD_KEYS = new Map(Object.entries(CHORD));

/**
 * File keys: always taken, wherever the focus is, even when the command cannot run now. The print
 * keys only where the studio can print (printSupported): elsewhere they go on to the studio, whose
 * Ctrl+P names its file:print, which the embedded studio does not register.
 */
const FILE_KEYS = new Map([
  ["Ctrl+KeyS", "ext:va-save"],
  ["Alt+KeyS", "ext:va-save"],
  ["Ctrl+Shift+KeyS", "ext:va-save-as"],
  ["Ctrl+KeyO", "ext:va-open"],
  ["Alt+KeyO", "ext:va-open"],
  ["Ctrl+KeyP", "ext:va-print"],
  ["Alt+KeyP", "ext:va-print"],
  // The studio binds Ctrl+F1 to the basic toolbox alone; taking it keeps that binding from also firing.
  ["Ctrl+F1", "ext:va-toolbox-cycle"],
]);
/** Alt+V is 다른 이름으로 저장, unless T comes within this time (투명 선). */
const ALT_V = "Alt+KeyV";
const ALT_V_MS = 650;
/** Ctrl+Shift+S in an F5 cell block is this, not 다른 이름으로 저장. */
const BLOCK_SUM = "table:block-sum";

/**
 * The app window's keys (src/main.ts), with the e.key it reads there. Sent as that key, not the
 * pressed one, so a key pressed in Hangul mode (e.key "ㅐ") still reaches the app as itself.
 */
const APP_KEYS = new Map([
  ["Ctrl+Shift+KeyO", "O"],
  ["F11", "F11"],
  ["Ctrl+Comma", ","],
]);

/** Taken only in the document, and only when the command can run. Alt+N (null) is swallowed. */
const EDIT_KEYS = new Map<string, string | null>([
  ["Ctrl+Shift+KeyC", "format:align-center"],
  ["Ctrl+Shift+KeyR", "format:align-right"],
  ["Ctrl+Shift+KeyT", "format:align-distribute"],
  ["Ctrl+F10", "insert:symbols"],
  ["Alt+Insert", "table:insert-row-col"],
  ["Alt+KeyN", null],
]);
const CHORD_START = "Ctrl+KeyN";

const MODIFIERS = new Set([
  "ShiftLeft", "ShiftRight", "ControlLeft", "ControlRight", "AltLeft", "AltRight", "MetaLeft", "MetaRight",
]);
const RELOAD_OR_HISTORY = new Set(["F5", "BrowserBack", "BrowserForward", "BrowserRefresh"]);
/** The studio's text input (input-handler.ts): the document has the keyboard when it is focused. */
const EDIT_INPUT = "문서 편집 입력";
/** A save pressed mid-composition waits for compositionend, or this long when that never comes. */
const COMPOSE_WAIT_MS = 500;
const DIALOG = { allowDialog: true };
/** Hangul compatibility jamo (ㄱ to ㆎ): e.key of a letter pressed in Hangul mode. */
const JAMO = /^[ㄱ-ㆎ]$/;
const IME_EVENTS = ["compositionstart", "compositionupdate", "beforeinput", "input"];

/**
 * The Hangul IME composes a key it owns even when its keydown is prevented, so a key taken here
 * would still leave its jamo in the document or a dialog's field. Armed by such a key, this takes
 * the one composition that follows it (and an input that repeats its text after it ends). It mirrors
 * the studio's CellBlockLetterImeGuard (command/contextual-shortcut.ts), which does this for its own
 * cell keys only.
 */
class ImeFollowupGuard {
  private state: "idle" | "armed" | "composition" = "idle";
  private ghostText = "";

  arm(e: KeyboardEvent): void {
    const imeOwned = e.key === "Process" || e.isComposing || e.keyCode === 229 || JAMO.test(e.key);
    this.state = imeOwned ? "armed" : "idle";
    this.ghostText = "";
  }

  /** True when the event belongs to the taken key; `text` is the studio input's value. */
  consume(type: string, text: string): boolean {
    // These come inside a composition and do not move it on.
    if (type === "compositionupdate" || type === "beforeinput") return this.state !== "idle";
    if (this.state === "idle") {
      if (type === "input" && this.ghostText && text === this.ghostText) {
        this.ghostText = "";
        return true;
      }
      if (type === "input") this.ghostText = "";
      return false;
    }
    if (this.state === "armed") {
      this.state = type === "compositionstart" ? "composition" : "idle";
      if (type === "compositionend" && text) this.ghostText = text;
      return true;
    }
    if (text) this.ghostText = text;
    if (type === "compositionend") this.state = "idle";
    return true;
  }

  reset(): void {
    this.state = "idle";
    this.ghostText = "";
  }
}

/** The table or picture caption command for what is selected, or null with neither. */
export function captionCommand(ctx: EditorContextLike): "table:caption-toggle" | "insert:caption-toggle" | null {
  if (ctx.inPictureObjectSelection) return "insert:caption-toggle";
  if (ctx.inTable || ctx.inCellSelectionMode || ctx.inTableObjectSelection) return "table:caption-toggle";
  return null;
}

/** 캡션 넣기 (Ctrl+N,C): one command for tables and pictures. */
export function registerCaption(automation: AutomationLike): void {
  automation.registerCommand({
    id: "ext:va-caption",
    label: HWP_CAPTION,
    shortcutLabel: "Ctrl+N,C",
    canExecute: (ctx) => {
      const id = captionCommand(ctx);
      return id !== null && automation.isEnabled(id);
    },
    execute: () => {
      const id = captionCommand(automation.getContext());
      if (id) automation.execute(id, undefined, DIALOG);
    },
  });
}

function comboOf(e: KeyboardEvent): string {
  return (e.ctrlKey ? "Ctrl+" : "") + (e.shiftKey ? "Shift+" : "") + (e.altKey ? "Alt+" : "") + (e.metaKey ? "Meta+" : "") + e.code;
}

/** Keys that would reload the frame or move its history (as the md viewer's isReloadOrHistoryKey). */
function reloadsOrNavigates(e: KeyboardEvent): boolean {
  if (RELOAD_OR_HISTORY.has(e.key) || RELOAD_OR_HISTORY.has(e.code)) return true;
  if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.code === "ArrowLeft" || e.code === "ArrowRight")) return true;
  return e.ctrlKey && (e.code === "KeyR" || e.key.toLowerCase() === "r");
}

/** A field other than the studio's text input: a dialog's or panel's input, select or editable. */
function inOtherInput(target: EventTarget | null): boolean {
  if (!(target instanceof Element) || target.getAttribute("aria-label") === EDIT_INPUT) return false;
  if (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT") return true;
  return target instanceof HTMLElement && target.isContentEditable;
}

/** Takes the keys on `win` until the returned function is called. `userAgent` defaults to win's. */
export function installKeys(
  win: Window,
  env: { automation: AutomationLike; handler(): VaHostHandler | null; userAgent?: string },
): () => void {
  const { automation } = env;
  const fileKeys = printSupported(env.userAgent ?? win.navigator.userAgent)
    ? FILE_KEYS
    : new Map([...FILE_KEYS].filter(([, id]) => id !== "ext:va-print"));
  /** The last keydown was part of an IME composition. */
  let composing = false;
  /** A file command pressed mid-composition, and its timer. */
  let pending: string | undefined;
  let pendingTimer: ReturnType<typeof setTimeout> | undefined;
  /** Set while Alt+V waits for T. */
  let altV: ReturnType<typeof setTimeout> | undefined;
  /** Ctrl+N was pressed and the next key decides. */
  let chord = false;
  /**
   * Armed only where a taken key can start a composition: the chord's second key and the key after
   * Alt+V. A Ctrl or Alt key starts none; its 229 means the user's own syllable is ending, and that
   * compositionend is the studio's (RF1).
   */
  const guard = new ImeFollowupGuard();
  const studioInput = () => win.document.querySelector<HTMLTextAreaElement>(`[aria-label="${EDIT_INPUT}"]`);

  const run = (id: string) => {
    if (automation.isEnabled(id)) automation.execute(id, undefined, DIALOG);
  };
  const consume = (e: KeyboardEvent) => {
    e.preventDefault();
    e.stopPropagation();
  };
  /** The document has the keyboard: no dialog is open, no other field is focused and the menu bar is not. */
  const editing = (e: KeyboardEvent) =>
    !win.document.querySelector(".modal-overlay") &&
    !inOtherInput(e.target) &&
    !(e.target instanceof Element && e.target.closest("#menu-bar"));

  const cancelPending = () => {
    clearTimeout(pendingTimer);
    pendingTimer = undefined;
    pending = undefined;
  };
  const flushAfter = (ms: number) => {
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => {
      const id = pending;
      cancelPending();
      if (id) run(id);
    }, ms);
  };
  // RF1: a save pressed while a syllable is composing runs after the studio has the syllable.
  const runFile = (id: string) => {
    if (composing) {
      pending = id;
      flushAfter(COMPOSE_WAIT_MS);
      return;
    }
    // The IME may hand the same key on again once the composition ends: it is the one waiting.
    if (pending === id) cancelPending();
    run(id);
  };
  const endAltV = () => {
    clearTimeout(altV);
    altV = undefined;
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (reloadsOrNavigates(e)) e.preventDefault();
    if (MODIFIERS.has(e.code)) return;
    composing = e.isComposing || e.keyCode === 229;
    // A composition the last taken key started ends with the next key; this one re-arms if taken.
    guard.reset();

    if (altV !== undefined) {
      if (e.code === "Escape" && !e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey) {
        // Cancels the wait: no save, and no composition to guard (Escape is never the IME's).
        consume(e);
        endAltV();
        return;
      }
      guard.arm(e);
      consume(e);
      if (e.repeat) return;
      endAltV();
      if (e.code === "KeyT" && !e.ctrlKey && !e.shiftKey && !e.metaKey) run("view:border-transparent");
      else runFile("ext:va-save-as");
      return;
    }

    if (chord) {
      if (e.repeat) {
        guard.arm(e);
        consume(e);
        return;
      }
      chord = false;
      const id = e.shiftKey || e.altKey || e.metaKey ? undefined : CHORD_KEYS.get(e.code);
      if (id && automation.isEnabled(id)) {
        // Before the command: a dialog taking the focus can end the composition at once.
        guard.arm(e);
        consume(e);
        automation.execute(id, undefined, DIALOG);
        return;
      }
      // Not in the table: the key goes on as usual.
    }

    const combo = comboOf(e);
    const file = fileKeys.get(combo);
    // F5 cell block: upstream's resolveCellBlockCtrlShiftS. The sum is taken here, with the other file keys.
    if (file === "ext:va-save-as" && automation.getContext().inCellSelectionMode && automation.isEnabled(BLOCK_SUM)) {
      consume(e);
      if (!e.repeat) automation.execute(BLOCK_SUM, undefined, DIALOG);
      return;
    }
    if (file || combo === ALT_V) {
      consume(e);
      if (e.repeat) return;
      if (file) runFile(file);
      else altV = setTimeout(() => {
        altV = undefined;
        runFile("ext:va-save-as");
      }, ALT_V_MS);
      return;
    }

    const appKey = APP_KEYS.get(combo);
    if (appKey) {
      consume(e);
      if (!e.repeat) {
        const { code, ctrlKey, shiftKey, altKey, metaKey } = e;
        env.handler()?.appKey({ code, key: appKey, ctrlKey, shiftKey, altKey, metaKey });
      }
      return;
    }

    if (combo === CHORD_START) {
      // WebView2 would open a new window.
      e.preventDefault();
      if (editing(e)) {
        e.stopPropagation();
        chord = true;
      }
      return;
    }

    if (EDIT_KEYS.has(combo) && editing(e)) {
      const id = EDIT_KEYS.get(combo);
      if (id === null) consume(e);
      else if (id && automation.isEnabled(id)) {
        consume(e);
        automation.execute(id, undefined, DIALOG);
      }
    }
  };

  /** Keeps the taken key's composition from every listener after this one, and empties the studio's input. */
  const onImeEvent = (e: Event) => {
    const field = studioInput();
    if (!guard.consume(e.type, e.type === "compositionstart" ? "" : (field?.value ?? ""))) return;
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
    if (field) field.value = "";
  };

  const onCompositionEnd = (e: Event) => {
    composing = false;
    // After the studio's own compositionend (on its text input) has recorded the syllable.
    if (pending) flushAfter(0);
    onImeEvent(e);
  };

  // The chord has no time limit, but it ends when the window loses the keyboard or the pointer moves the caret.
  const endChord = () => {
    chord = false;
  };
  const onHidden = () => {
    if (win.document.hidden) endChord();
  };

  win.addEventListener("keydown", onKeyDown, true);
  win.addEventListener("compositionend", onCompositionEnd, true);
  win.addEventListener("blur", endChord);
  win.addEventListener("mousedown", endChord, true);
  win.document.addEventListener("visibilitychange", onHidden);
  for (const type of IME_EVENTS) win.addEventListener(type, onImeEvent, true);
  return () => {
    win.removeEventListener("blur", endChord);
    win.removeEventListener("mousedown", endChord, true);
    win.document.removeEventListener("visibilitychange", onHidden);
    win.removeEventListener("keydown", onKeyDown, true);
    win.removeEventListener("compositionend", onCompositionEnd, true);
    for (const type of IME_EVENTS) win.removeEventListener(type, onImeEvent, true);
    cancelPending();
    endAltV();
    chord = false;
    guard.reset();
  };
}
