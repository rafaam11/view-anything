// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { VaHostHandler } from "../src/office/hwp/studio-ext/contract";
import { CHORD, captionCommand, installKeys, registerCaption } from "../src/office/hwp/studio-ext/keys";
import { HWP_CAPTION } from "../src/ui/strings";
import { type FakeAutomation, fakeAutomation, LINUX_UA, WINDOWS_UA } from "./studio-fakes";

type Press = {
  code: string;
  key?: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
  isComposing?: boolean;
  keyCode?: number;
};

function fakeHandler() {
  return {
    run: vi.fn(),
    appKey: vi.fn(),
    openExternal: vi.fn(),
    disabledReason: (() => null) as VaHostHandler["disabledReason"],
  };
}

let automation: FakeAutomation;
let handler: ReturnType<typeof fakeHandler>;
let dispose: () => void;
/** The studio's own text input. */
let input: HTMLTextAreaElement;
/** The codes of the keydowns that got past keys.ts to the studio's document listeners. */
let passed: string[];
const onDocument = (e: Event) => {
  passed.push((e as KeyboardEvent).code);
};

beforeEach(() => {
  vi.useFakeTimers();
  document.body.replaceChildren();
  input = document.createElement("textarea");
  input.setAttribute("aria-label", "문서 편집 입력");
  document.body.append(input);
  input.focus();
  automation = fakeAutomation();
  handler = fakeHandler();
  passed = [];
  document.addEventListener("keydown", onDocument, true);
  dispose = installKeys(window, { automation, handler: () => handler, userAgent: WINDOWS_UA });
});

afterEach(() => {
  dispose();
  document.removeEventListener("keydown", onDocument, true);
  vi.useRealTimers();
});

/** Presses a key in the studio's text input (or in `target`) and returns the event. */
function press(init: Press, target: EventTarget = input): KeyboardEvent {
  const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: init.code, ...init });
  target.dispatchEvent(e);
  return e;
}
const ids = () => automation.calls.map((c) => c[0]);
const ctrlN = (target?: EventTarget) => press({ code: "KeyN", key: "n", ctrlKey: true }, target);
const altV = () => press({ code: "KeyV", key: "v", altKey: true });

// --- File keys: always taken ---

test.each([
  [{ code: "KeyS", key: "s", ctrlKey: true }, "ext:va-save"],
  [{ code: "KeyS", key: "s", altKey: true }, "ext:va-save"],
  [{ code: "KeyS", key: "S", ctrlKey: true, shiftKey: true }, "ext:va-save-as"],
  [{ code: "KeyO", key: "o", ctrlKey: true }, "ext:va-open"],
  [{ code: "KeyO", key: "o", altKey: true }, "ext:va-open"],
  [{ code: "KeyP", key: "p", ctrlKey: true }, "ext:va-print"],
  [{ code: "KeyP", key: "p", altKey: true }, "ext:va-print"],
] as [Press, string][])("file key %o runs %s and is taken", (init, id) => {
  const e = press(init);
  expect(ids()).toEqual([id]);
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
});

test("a file key is taken even when its command cannot run", () => {
  automation.enabled["ext:va-print"] = false; // not registered until printing comes
  const e = press({ code: "KeyP", key: "p", ctrlKey: true });
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
  expect(ids()).toEqual([]);
});

test.each([
  ["Linux (WebKitGTK)", LINUX_UA, false],
  ["Windows (WebView2)", WINDOWS_UA, true],
])("Ctrl+P and Alt+P are print keys only where printing works: %s", (_, userAgent, print) => {
  dispose();
  dispose = installKeys(window, { automation, handler: () => handler, userAgent });
  const ctrl = press({ code: "KeyP", key: "p", ctrlKey: true });
  const alt = press({ code: "KeyP", key: "p", altKey: true });
  expect([ctrl.defaultPrevented, alt.defaultPrevented]).toEqual([print, print]);
  const printed = print ? ["ext:va-print", "ext:va-print"] : [];
  expect(ids()).toEqual(printed);
  // Elsewhere they go on to the studio like any key not taken here.
  expect(passed).toEqual(print ? [] : ["KeyP", "KeyP"]);
  // The other file keys stay.
  expect(press({ code: "KeyS", key: "s", ctrlKey: true }).defaultPrevented).toBe(true);
  expect(ids()).toEqual([...printed, "ext:va-save"]);
});

test("a held file key is taken but runs once", () => {
  press({ code: "KeyS", key: "s", ctrlKey: true });
  const held = press({ code: "KeyS", key: "s", ctrlKey: true, repeat: true });
  expect(held.defaultPrevented).toBe(true);
  expect(ids()).toEqual(["ext:va-save"]);
});

test.each(["ㄴ", "Process"])("keys go by e.code when e.key is %s", (key) => {
  press({ code: "KeyS", key, ctrlKey: true });
  ctrlN();
  press({ code: "KeyT", key: key === "Process" ? key : "ㅅ" });
  press({ code: "KeyC", key: key === "Process" ? key : "ㅊ", ctrlKey: true, shiftKey: true });
  expect(ids()).toEqual(["ext:va-save", "table:create", "format:align-center"]);
});

// --- RF1: a save pressed during composition ---

test.each([{ isComposing: true }, { keyCode: 229 }])("a save pressed during composition waits for its end (%o)", (flags) => {
  const e = press({ code: "KeyS", key: "Process", ctrlKey: true, ...flags });
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
  expect(ids()).toEqual([]);
  input.dispatchEvent(new Event("compositionend", { bubbles: true }));
  expect(ids()).toEqual([]); // the studio records the last syllable first
  vi.runAllTimers();
  expect(ids()).toEqual(["ext:va-save"]);
});

test("the same key handed on again after the composition still saves once", () => {
  press({ code: "KeyS", key: "Process", ctrlKey: true, keyCode: 229 });
  input.dispatchEvent(new Event("compositionend", { bubbles: true }));
  press({ code: "KeyS", key: "s", ctrlKey: true });
  vi.runAllTimers();
  expect(ids()).toEqual(["ext:va-save"]);
});

test("a composition that never reports its end does not hold the save for good", () => {
  press({ code: "KeyS", key: "Process", ctrlKey: true, isComposing: true });
  vi.advanceTimersByTime(499);
  expect(ids()).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(ids()).toEqual(["ext:va-save"]);
  input.dispatchEvent(new Event("compositionend", { bubbles: true }));
  vi.runAllTimers();
  expect(ids()).toEqual(["ext:va-save"]);
});

// --- Alt+V: 다른 이름으로 저장, or 투명 선 with T ---

test("Alt+V, then T within 650 ms is 투명 선", () => {
  expect(altV().defaultPrevented).toBe(true);
  vi.advanceTimersByTime(649);
  const t = press({ code: "KeyT", key: "t", altKey: true });
  expect(t.defaultPrevented).toBe(true);
  vi.runAllTimers();
  expect(ids()).toEqual(["view:border-transparent"]);
  expect(passed).toEqual([]);
});

test("Alt+V, then another key swallows that key and saves under another name", () => {
  altV();
  const x = press({ code: "KeyX", key: "x" });
  expect(x.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
  expect(ids()).toEqual(["ext:va-save-as"]);
  vi.runAllTimers();
  expect(ids()).toEqual(["ext:va-save-as"]);
});

test("Alt+V alone saves under another name after 650 ms", () => {
  altV();
  press({ code: "AltLeft", key: "Alt", altKey: true, repeat: true }); // Alt still held
  vi.advanceTimersByTime(649);
  expect(ids()).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(ids()).toEqual(["ext:va-save-as"]);
  const t = press({ code: "KeyT", key: "t" });
  expect(t.defaultPrevented).toBe(false);
  expect(passed).toEqual(["AltLeft", "KeyT"]);
  expect(ids()).toEqual(["ext:va-save-as"]);
});

test("Alt+V, then Escape cancels: nothing is saved and the Escape is taken", () => {
  altV();
  const esc = press({ code: "Escape", key: "Escape" });
  expect(esc.defaultPrevented).toBe(true);
  vi.advanceTimersByTime(1000);
  expect(ids()).toEqual([]);
  expect(passed).toEqual([]);
  // The wait is over: the next key is an ordinary key.
  expect(press({ code: "KeyX", key: "x" }).defaultPrevented).toBe(false);
});

// --- Ctrl+Shift+S in an F5 cell block ---

test("Ctrl+Shift+S in an F5 cell block runs the block sum", () => {
  dispose();
  automation = fakeAutomation({ inCellSelectionMode: true });
  dispose = installKeys(window, { automation, handler: () => handler, userAgent: WINDOWS_UA });
  const e = press({ code: "KeyS", key: "S", ctrlKey: true, shiftKey: true });
  expect(e.defaultPrevented).toBe(true);
  expect(automation.calls).toEqual([["table:block-sum", undefined, { allowDialog: true }]]);
  expect(passed).toEqual([]);
});

test("Ctrl+Shift+S in a cell block whose sum cannot run still saves under another name", () => {
  dispose();
  automation = fakeAutomation({ inCellSelectionMode: true });
  automation.enabled["table:block-sum"] = false;
  dispose = installKeys(window, { automation, handler: () => handler, userAgent: WINDOWS_UA });
  const e = press({ code: "KeyS", key: "S", ctrlKey: true, shiftKey: true });
  expect(e.defaultPrevented).toBe(true);
  expect(ids()).toEqual(["ext:va-save-as"]);
});

// --- A chord ends when the window loses the keyboard ---

function hide(): void {
  Object.defineProperty(document, "hidden", { configurable: true, value: true });
  document.dispatchEvent(new Event("visibilitychange"));
  Reflect.deleteProperty(document, "hidden");
}
const leave: Record<string, () => void> = {
  blur: () => window.dispatchEvent(new Event("blur")),
  mousedown: () => document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })),
  visibilitychange: hide,
};

test.each(["blur", "mousedown", "visibilitychange"])("Ctrl+N, then %s ends the chord", (type) => {
  ctrlN();
  leave[type]();
  const t = press({ code: "KeyT", key: "t" });
  expect(t.defaultPrevented).toBe(false);
  expect(ids()).toEqual([]);
});

test("the returned cleanup removes the blur, mousedown and visibilitychange listeners", () => {
  // Spies call through, so the real listeners come off too.
  const adds = [vi.spyOn(window, "addEventListener"), vi.spyOn(document, "addEventListener")];
  const removes = [vi.spyOn(window, "removeEventListener"), vi.spyOn(document, "removeEventListener")];
  const off = installKeys(window, { automation, handler: () => handler, userAgent: WINDOWS_UA });
  off();
  const names = (spies: typeof adds, who: number) => spies[who].mock.calls.map((c) => c[0]);
  for (const [who, type] of [[0, "blur"], [0, "mousedown"], [1, "visibilitychange"]] as const) {
    expect(names(adds, who)).toContain(type);
    expect(names(removes, who)).toContain(type);
  }
  for (const s of [...adds, ...removes]) s.mockRestore();
});

// --- App keys ---

test.each([
  { code: "KeyO", key: "O", ctrlKey: true, shiftKey: true },
  { code: "F11", key: "F11" },
  { code: "Comma", key: ",", ctrlKey: true },
] as Press[])("app key %o is taken and handed to the app", (init) => {
  const e = press(init);
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
  expect(ids()).toEqual([]);
  expect(handler.appKey).toHaveBeenCalledWith({
    code: init.code,
    key: init.key,
    ctrlKey: init.ctrlKey === true,
    shiftKey: init.shiftKey === true,
    altKey: false,
    metaKey: false,
  });
});

test("an app key pressed in Hangul mode reaches the app with the key it reads", () => {
  press({ code: "KeyO", key: "ㅐ", ctrlKey: true, shiftKey: true });
  expect(handler.appKey).toHaveBeenCalledWith(expect.objectContaining({ code: "KeyO", key: "O" }));
});

test("a held app key is taken but not handed on again", () => {
  const e = press({ code: "F11", key: "F11", repeat: true });
  expect(e.defaultPrevented).toBe(true);
  expect(handler.appKey).not.toHaveBeenCalled();
});

test("an app key with no handler yet is still taken", () => {
  dispose();
  dispose = installKeys(window, { automation, handler: () => null });
  expect(press({ code: "F11", key: "F11" }).defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
});

// --- Ctrl+N chords ---

test("CHORD is HWP 2024's Ctrl+N table", () => {
  expect(CHORD).toEqual({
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
});

test.each([
  ["KeyT", "table:create"],
  ["KeyI", "insert:image"],
  ["KeyB", "insert:textbox"],
  ["KeyM", "insert:equation"],
  ["KeyC", "ext:va-caption"],
  ["KeyN", "insert:footnote"],
  ["KeyE", "insert:endnote"],
  ["KeyA", "table:split"],
  ["KeyZ", "table:attach"],
])("Ctrl+N, %s runs %s", (code, id) => {
  expect(ctrlN().defaultPrevented).toBe(true);
  const second = press({ code, key: code.slice(3).toLowerCase() });
  expect(second.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
  expect(automation.calls).toEqual([[id, undefined, { allowDialog: true }]]);
});

test("the chord has no time limit, and the second key may come with Ctrl still down", () => {
  ctrlN();
  vi.advanceTimersByTime(60_000);
  press({ code: "KeyT", key: "t", ctrlKey: true });
  expect(ids()).toEqual(["table:create"]);
});

test("Shift going down keeps the chord open", () => {
  ctrlN();
  press({ code: "ShiftLeft", key: "Shift", shiftKey: true });
  press({ code: "KeyT", key: "t" });
  expect(ids()).toEqual(["table:create"]);
});

test("a held Ctrl+N keeps the chord open", () => {
  ctrlN();
  expect(press({ code: "KeyN", key: "n", ctrlKey: true, repeat: true }).defaultPrevented).toBe(true);
  press({ code: "KeyT", key: "t" });
  expect(ids()).toEqual(["table:create"]);
});

test.each([
  { code: "KeyT", key: "T", shiftKey: true },
  { code: "KeyT", key: "t", altKey: true },
  { code: "KeyX", key: "x" },
] as Press[])("Ctrl+N, then %o ends the chord and the key goes on as usual", (init) => {
  ctrlN();
  const second = press(init);
  expect(second.defaultPrevented).toBe(false);
  const after = press({ code: "KeyT", key: "t" });
  expect(after.defaultPrevented).toBe(false);
  expect(passed).toEqual([init.code, "KeyT"]);
  expect(ids()).toEqual([]);
});

test("Ctrl+N, then a key whose command cannot run ends the chord and the key goes on", () => {
  automation.enabled["table:split"] = false;
  ctrlN();
  const a = press({ code: "KeyA", key: "a" });
  expect(a.defaultPrevented).toBe(false);
  expect(passed).toEqual(["KeyA"]);
  expect(ids()).toEqual([]);
});

// --- 2024 keys ---

test.each([
  [{ code: "KeyC", key: "C", ctrlKey: true, shiftKey: true }, "format:align-center"],
  [{ code: "KeyR", key: "R", ctrlKey: true, shiftKey: true }, "format:align-right"],
  [{ code: "KeyT", key: "T", ctrlKey: true, shiftKey: true }, "format:align-distribute"],
  [{ code: "F10", key: "F10", ctrlKey: true }, "insert:symbols"],
  [{ code: "Insert", key: "Insert", altKey: true }, "table:insert-row-col"],
] as [Press, string][])("%o runs %s", (init, id) => {
  const e = press(init);
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
  expect(automation.calls).toEqual([[id, undefined, { allowDialog: true }]]);
});

test("Alt+N is swallowed", () => {
  const e = press({ code: "KeyN", key: "n", altKey: true });
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
  expect(ids()).toEqual([]);
});

test("F5 runs nothing and reaches the studio, but cannot reload the frame", () => {
  const e = press({ code: "F5", key: "F5" });
  expect(ids()).toEqual([]);
  expect(passed).toEqual(["F5"]);
  expect(e.defaultPrevented).toBe(true);
});

test.each([
  { code: "F5", key: "F5", ctrlKey: true },
  { code: "KeyR", key: "r", ctrlKey: true },
  { code: "KeyR", key: "ㄱ", ctrlKey: true },
  { code: "BrowserBack", key: "BrowserBack" },
  { code: "BrowserForward", key: "BrowserForward" },
  { code: "BrowserRefresh", key: "BrowserRefresh" },
  { code: "ArrowLeft", key: "ArrowLeft", altKey: true },
  { code: "ArrowRight", key: "ArrowRight", altKey: true },
] as Press[])("%o cannot reload the frame or move its history, and still reaches the studio", (init) => {
  const e = press(init);
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual([init.code]);
  expect(ids()).toEqual([]);
});

test("Ctrl+F1 cycles the toolboxes and never reaches the studio's own binding", () => {
  const e = press({ code: "F1", key: "F1", ctrlKey: true });
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
  expect(ids()).toEqual(["ext:va-toolbox-cycle"]);
});

test("Ctrl+F1 works in a dialog or another field too", () => {
  const field = document.createElement("input");
  document.body.append(field);
  expect(press({ code: "F1", key: "F1", ctrlKey: true }, field).defaultPrevented).toBe(true);
  expect(ids()).toEqual(["ext:va-toolbox-cycle"]);
  expect(passed).toEqual([]);
});

test("Ctrl+F1 pressed mid-composition waits for the composition to end", () => {
  const e = press({ code: "F1", key: "Process", ctrlKey: true, keyCode: 229 });
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual([]);
  expect(ids()).toEqual([]);
  input.dispatchEvent(new Event("compositionend", { bubbles: true }));
  vi.runAllTimers();
  expect(ids()).toEqual(["ext:va-toolbox-cycle"]);
});

test("a 2024 key whose command cannot run is left alone", () => {
  automation.enabled["format:align-center"] = false;
  const e = press({ code: "KeyC", key: "C", ctrlKey: true, shiftKey: true });
  expect(e.defaultPrevented).toBe(false);
  expect(passed).toEqual(["KeyC"]);
  expect(ids()).toEqual([]);
});

test("Ctrl+Shift+R whose command cannot run still cannot reload the frame", () => {
  automation.enabled["format:align-right"] = false;
  const e = press({ code: "KeyR", key: "R", ctrlKey: true, shiftKey: true });
  expect(e.defaultPrevented).toBe(true);
  expect(passed).toEqual(["KeyR"]);
  expect(ids()).toEqual([]);
});

// --- A dialog, or another input ---

function elsewhere(where: string): EventTarget {
  if (where === "modal") {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    document.body.append(overlay);
    return input;
  }
  const field = document.createElement(where === "editable" ? "div" : where);
  if (where === "editable") field.contentEditable = "true";
  document.body.append(field);
  return field;
}

test.each(["modal", "input", "textarea", "select", "editable"])(
  "with a %s, 2024 keys and Ctrl+N are skipped while file and app keys still work",
  (where) => {
    const target = elsewhere(where);
    expect(press({ code: "KeyC", key: "C", ctrlKey: true, shiftKey: true }, target).defaultPrevented).toBe(false);
    expect(press({ code: "KeyN", key: "n", altKey: true }, target).defaultPrevented).toBe(false);
    expect(ctrlN(target).defaultPrevented).toBe(true); // it would open a new window
    expect(press({ code: "KeyT", key: "t" }, target).defaultPrevented).toBe(false);
    expect(passed).toEqual(["KeyC", "KeyN", "KeyN", "KeyT"]);
    expect(press({ code: "F5", key: "F5" }, target).defaultPrevented).toBe(true);

    expect(press({ code: "KeyS", key: "s", ctrlKey: true }, target).defaultPrevented).toBe(true);
    expect(press({ code: "F11", key: "F11" }, target).defaultPrevented).toBe(true);
    expect(ids()).toEqual(["ext:va-save"]);
    expect(handler.appKey).toHaveBeenCalledTimes(1);
  },
);

// --- The composition after a taken Hangul key ---

/** What the studio's text input hears of a composition, in the order the IME sends it. */
const IME_EVENTS = ["compositionstart", "beforeinput", "compositionupdate", "input", "compositionend"];

/** The studio's composition listeners on its text input (added after keys.ts, as in the frame): what they see. */
function studioSees(): string[] {
  const seen: string[] = [];
  for (const type of IME_EVENTS) input.addEventListener(type, (e) => seen.push(e.type));
  return seen;
}

/** The Hangul IME's composition of one jamo, which comes after a key it owns even when its keydown was prevented. */
function compose(text: string): void {
  const fire = (e: Event) => input.dispatchEvent(e);
  fire(new Event("compositionstart", { bubbles: true }));
  fire(new InputEvent("beforeinput", { bubbles: true, data: text, inputType: "insertCompositionText" }));
  fire(new Event("compositionupdate", { bubbles: true }));
  input.value = text;
  fire(new InputEvent("input", { bubbles: true, data: text, inputType: "insertCompositionText" }));
  fire(new Event("compositionend", { bubbles: true }));
}

test.each([
  { key: "Process", keyCode: 229 },
  { key: "ㅜ" },
])("Ctrl+N, then N in Hangul mode (%o) adds the footnote once and its jamo never reaches the studio", (ime) => {
  const seen = studioSees();
  const late: string[] = [];
  const onLate = (e: Event) => late.push(e.type);
  for (const type of IME_EVENTS) window.addEventListener(type, onLate, true);
  ctrlN();
  const n = press({ code: "KeyN", ...ime });
  compose("ㅜ");
  for (const type of IME_EVENTS) window.removeEventListener(type, onLate, true);
  expect(n.defaultPrevented).toBe(true);
  expect(ids()).toEqual(["insert:footnote"]);
  expect(seen).toEqual([]);
  expect(late).toEqual([]);
  expect(input.value).toBe("");
});

test.each([
  ["KeyT", "view:border-transparent"],
  ["KeyM", "ext:va-save-as"],
])("Alt+V, then %s in Hangul mode runs %s once and its jamo never reaches the studio", (code, id) => {
  const seen = studioSees();
  altV();
  press({ code, key: "Process", keyCode: 229 });
  compose("ㅅ");
  vi.runAllTimers();
  expect(ids()).toEqual([id]);
  expect(seen).toEqual([]);
  expect(input.value).toBe("");
});

test("an input that repeats the taken composition's text after its end is taken once", () => {
  const seen = studioSees();
  ctrlN();
  press({ code: "KeyT", key: "Process", keyCode: 229 });
  input.dispatchEvent(new Event("compositionstart", { bubbles: true }));
  input.value = "ㅅ";
  input.dispatchEvent(new Event("compositionend", { bubbles: true }));
  expect(input.value).toBe("");
  const trailing = () => {
    input.value = "ㅅ";
    input.dispatchEvent(new InputEvent("input", { bubbles: true, data: "ㅅ" }));
  };
  trailing();
  expect(seen).toEqual([]);
  expect(input.value).toBe("");
  trailing();
  expect(seen).toEqual(["input"]);
  expect(input.value).toBe("ㅅ");
});

test("after the taken key's composition ends, the next one reaches the studio untouched", () => {
  const seen = studioSees();
  ctrlN();
  press({ code: "KeyT", key: "Process", keyCode: 229 });
  compose("ㅅ");
  compose("가");
  expect(seen).toEqual(IME_EVENTS);
  expect(input.value).toBe("가");
});

test.each([
  { code: "KeyA", key: "a" },
  { code: "KeyA", key: "Process", keyCode: 229 },
] as Press[])("a new key %o that is not taken ends the guard before its composition", (next) => {
  const seen = studioSees();
  ctrlN();
  press({ code: "KeyT", key: "Process", keyCode: 229 }); // its composition never came
  expect(press(next).defaultPrevented).toBe(false);
  compose("ㅁ");
  expect(seen).toEqual(IME_EVENTS);
  expect(input.value).toBe("ㅁ");
});

test("a Hangul key that is not taken leaves its composition to the studio", () => {
  const seen = studioSees();
  expect(press({ code: "KeyA", key: "Process", keyCode: 229 }).defaultPrevented).toBe(false);
  compose("ㅁ");
  automation.enabled["table:split"] = false;
  ctrlN();
  expect(press({ code: "KeyA", key: "Process", keyCode: 229 }).defaultPrevented).toBe(false);
  compose("ㅁ");
  expect(seen).toEqual([...IME_EVENTS, ...IME_EVENTS]);
  expect(input.value).toBe("ㅁ");
});

test("a save taken mid-composition leaves that composition's end to the studio", () => {
  const seen = studioSees();
  press({ code: "KeyS", key: "Process", ctrlKey: true, keyCode: 229 });
  input.value = "가";
  input.dispatchEvent(new Event("compositionend", { bubbles: true }));
  expect(seen).toEqual(["compositionend"]);
  expect(input.value).toBe("가");
  vi.runAllTimers();
  expect(ids()).toEqual(["ext:va-save"]);
});

// --- Dispose ---

test("the returned function also stops guarding a taken key's composition", () => {
  const seen = studioSees();
  ctrlN();
  press({ code: "KeyT", key: "Process", keyCode: 229 });
  dispose();
  compose("ㅅ");
  expect(seen).toEqual(IME_EVENTS);
});

test("the returned function gives the keys back and drops what was waiting", () => {
  press({ code: "KeyS", key: "Process", ctrlKey: true, isComposing: true });
  altV();
  dispose();
  input.dispatchEvent(new Event("compositionend", { bubbles: true }));
  vi.runAllTimers();
  expect(ids()).toEqual([]);
  const s = press({ code: "KeyS", key: "s", ctrlKey: true });
  expect(s.defaultPrevented).toBe(false);
  expect(passed).toEqual(["KeyS"]);
});

// --- Caption ---

const ctx = fakeAutomation().getContext();

test("captionCommand follows what is selected", () => {
  expect(captionCommand({ ...ctx, inCellSelectionMode: true })).toBe("table:caption-toggle");
  expect(captionCommand({ ...ctx, inTable: true })).toBe("table:caption-toggle");
  expect(captionCommand({ ...ctx, inTableObjectSelection: true })).toBe("table:caption-toggle");
  expect(captionCommand({ ...ctx, inPictureObjectSelection: true })).toBe("insert:caption-toggle");
  // A picture selected in a table cell gets the caption, not the table.
  expect(captionCommand({ ...ctx, inTable: true, inPictureObjectSelection: true })).toBe("insert:caption-toggle");
  expect(captionCommand(ctx)).toBeNull();
});

test("ext:va-caption runs the caption command of what is selected", () => {
  const a = fakeAutomation({ inTable: true });
  registerCaption(a);
  expect(a.label("ext:va-caption")).toBe(HWP_CAPTION);
  expect(a.shortcut("ext:va-caption")).toBe("Ctrl+N,C");
  expect(a.isEnabled("ext:va-caption")).toBe(true);
  a.execute("ext:va-caption");
  expect(a.calls).toEqual([
    ["ext:va-caption", undefined, undefined],
    ["table:caption-toggle", undefined, { allowDialog: true }],
  ]);
});

test("ext:va-caption cannot run with nothing to caption, or when the caption command cannot", () => {
  const none = fakeAutomation();
  registerCaption(none);
  expect(none.isEnabled("ext:va-caption")).toBe(false);

  const picture = fakeAutomation({ inPictureObjectSelection: true });
  picture.enabled["insert:caption-toggle"] = false;
  registerCaption(picture);
  expect(picture.isEnabled("ext:va-caption")).toBe(false);
});
