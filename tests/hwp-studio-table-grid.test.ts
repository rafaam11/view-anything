// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TableCreateDialog } from "../vendor/rhwp/rhwp-studio/src/ui/table-create-dialog";

const ROWS = 8;
const COLS = 10;

let dialog: TableCreateDialog;
let onApply: ReturnType<typeof vi.fn>;
let opener: HTMLTextAreaElement;

function cells(): HTMLButtonElement[] {
  return [...document.querySelectorAll<HTMLButtonElement>("button[aria-label$='표 만들기']")].filter((b) =>
    /^\d+줄 \d+칸 표 만들기$/.test(b.getAttribute("aria-label") ?? ""),
  );
}

function cell(row: number, col: number): HTMLButtonElement {
  const found = cells().find((c) => c.getAttribute("aria-label") === `${row}줄 ${col}칸 표 만들기`);
  if (!found) throw new Error(`no cell ${row}x${col}`);
  return found;
}

function label(): HTMLElement {
  const el = document.querySelector<HTMLElement>("[aria-live='polite']");
  if (!el) throw new Error("no live label");
  return el;
}

function key(target: Element, k: string): void {
  target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
}

function popupOpen(): boolean {
  return cells().length > 0;
}

beforeEach(() => {
  document.body.innerHTML = "";
  opener = document.createElement("textarea");
  document.body.appendChild(opener);
  opener.focus();
  dialog = new TableCreateDialog();
  onApply = vi.fn();
  dialog.onApply = onApply;
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("table create grid keyboard access", () => {
  it("builds 80 named buttons with one roving tab stop", () => {
    dialog.show();
    const all = cells();
    expect(all).toHaveLength(ROWS * COLS);
    expect(all.every((c) => c.tagName === "BUTTON")).toBe(true);
    expect(cell(3, 4).getAttribute("aria-label")).toBe("3줄 4칸 표 만들기");
    expect(all.filter((c) => c.tabIndex === 0)).toEqual([cell(1, 1)]);
    expect(all.filter((c) => c.tabIndex === -1)).toHaveLength(ROWS * COLS - 1);
  });

  it("focuses the 1x1 cell on show and labels it", () => {
    dialog.show();
    expect(document.activeElement).toBe(cell(1, 1));
    expect(label().textContent).toBe("1 × 1");
    expect(label().getAttribute("aria-live")).toBe("polite");
  });

  it("moves focus, tab stop and label with the arrow keys", () => {
    dialog.show();
    key(cell(1, 1), "ArrowRight");
    expect(document.activeElement).toBe(cell(1, 2));
    expect(cell(1, 2).tabIndex).toBe(0);
    expect(cell(1, 1).tabIndex).toBe(-1);
    expect(label().textContent).toBe("2 × 1");
    key(cell(1, 2), "ArrowDown");
    expect(document.activeElement).toBe(cell(2, 2));
    expect(label().textContent).toBe("2 × 2");
    key(cell(2, 2), "ArrowLeft");
    key(cell(2, 1), "ArrowUp");
    expect(document.activeElement).toBe(cell(1, 1));
  });

  it("stops at the edges", () => {
    dialog.show();
    key(cell(1, 1), "ArrowLeft");
    key(cell(1, 1), "ArrowUp");
    expect(document.activeElement).toBe(cell(1, 1));
    for (let i = 0; i < 20; i++) key(document.activeElement as Element, "ArrowRight");
    expect(document.activeElement).toBe(cell(1, COLS));
    expect(label().textContent).toBe(`${COLS} × 1`);
    for (let i = 0; i < 20; i++) key(document.activeElement as Element, "ArrowDown");
    expect(document.activeElement).toBe(cell(ROWS, COLS));
    expect(label().textContent).toBe(`${COLS} × ${ROWS}`);
  });

  it("highlights the rectangle up to the focused cell", () => {
    dialog.show();
    key(cell(1, 1), "ArrowRight");
    key(cell(1, 2), "ArrowDown");
    const inside = cell(2, 2).style.background;
    expect(cell(1, 1).style.background).toBe(inside);
    expect(cell(2, 2).style.background).toBe(inside);
    expect(cell(3, 3).style.background).not.toBe(inside);
  });

  it("applies with Enter using the focused size and closes", () => {
    dialog.show();
    key(cell(1, 1), "ArrowRight");
    key(cell(1, 2), "ArrowDown");
    key(cell(2, 2), "ArrowDown");
    key(cell(3, 2), "Enter");
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith(3, 2);
    expect(popupOpen()).toBe(false);
  });

  it("applies with Space", () => {
    dialog.show();
    key(cell(1, 1), "ArrowDown");
    key(cell(2, 1), " ");
    expect(onApply).toHaveBeenCalledWith(2, 1);
    expect(popupOpen()).toBe(false);
  });

  it("applies with a click on a cell", () => {
    dialog.show();
    cell(5, 7).click();
    expect(onApply).toHaveBeenCalledWith(5, 7);
    expect(popupOpen()).toBe(false);
  });

  it("closes with Escape and restores focus to the opener", () => {
    dialog.show();
    expect(document.activeElement).toBe(cell(1, 1));
    key(cell(1, 1), "Escape");
    expect(popupOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
    expect(onApply).not.toHaveBeenCalled();
  });

  it("restores focus when the cancel button is used", () => {
    dialog.show();
    const cancel = [...document.querySelectorAll("button")].find((b) => !b.getAttribute("aria-label"));
    cancel?.click();
    expect(popupOpen()).toBe(false);
    expect(document.activeElement).toBe(opener);
  });

  it("makes the footer a keyboard-operable button that opens the detail dialog", () => {
    dialog.show();
    const footer = [...document.querySelectorAll<HTMLElement>("button")].find((b) => b.textContent?.includes("⊞"));
    expect(footer).toBeTruthy();
    expect(footer?.tabIndex).toBe(0);
    footer?.click();
    expect(popupOpen()).toBe(false);
    expect(document.querySelector(".modal-overlay input[type='number']")).toBeTruthy();
    expect(document.activeElement).toBe(document.querySelector(".modal-overlay input[type='number']"));
  });
});
