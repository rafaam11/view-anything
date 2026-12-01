// @vitest-environment happy-dom
import { expect, test } from "vitest";
import { officeStatusBar, scaleToSlider, sliderToScale } from "../src/office/zoom";

test("the slider is 10% at the left, 100% in the middle and 400% at the right, both ways", () => {
  expect([0, 50, 100].map(sliderToScale)).toEqual([0.1, 1, 4]);
  for (const scale of [0.1, 0.25, 0.73, 1, 1.5, 4]) expect(sliderToScale(scaleToSlider(scale))).toBeCloseTo(scale, 10);
});

test("the status bar zooms by buttons, slider (snapping to 100%), percentage and fit", () => {
  const area = document.createElement("div");
  const applied: number[] = [];
  const bar = officeStatusBar(area, s => applied.push(s), () => 0.5);
  document.body.append(bar.element);
  bar.zoom.fit();
  expect(applied.at(-1)).toBe(0.5);
  const slider = bar.element.querySelector<HTMLInputElement>("input[type=range]")!;
  slider.value = "51"; slider.dispatchEvent(new Event("input"));
  expect(applied.at(-1)).toBe(1);
  slider.value = "75"; slider.dispatchEvent(new Event("input"));
  expect(applied.at(-1)).toBe(2.5);
  expect(bar.element.querySelector(".office-zoom")!.textContent).toBe("250%");
  bar.element.querySelector<HTMLButtonElement>(".office-zoom")!.click();
  expect(applied.at(-1)).toBe(1);
  bar.element.querySelector<HTMLButtonElement>('[aria-label="축소"]')!.click();
  expect(applied.at(-1)).toBe(0.8);
  bar.zoom.refit(); // not fitted any more: stays
  expect(applied.at(-1)).toBe(0.8);
  bar.info(["슬라이드 1/2", "", "읽기 전용"]);
  expect(bar.element.querySelector("[role=status]")!.textContent).toBe("슬라이드 1/2   읽기 전용");
});

test("after a pointer has used the zoom, the keys go back to the page; the keyboard's own use keeps its focus", () => {
  const area = document.createElement("div"); area.tabIndex = 0;
  const applied: number[] = [];
  const bar = officeStatusBar(area, s => applied.push(s), () => 0.5);
  document.body.replaceChildren(area, bar.element);
  const control = (selector: string) => bar.element.querySelector<HTMLElement>(selector)!;
  const buttons = ['[aria-label="축소"]', '[aria-label="확대"]', ".office-zoom", '[aria-label="창에 맞춤"]'].map(control);
  for (const button of buttons) {
    button.focus();
    const before = applied.length;
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    expect(applied.length, button.getAttribute("aria-label") ?? button.textContent!).toBe(before + 1);
    expect(document.activeElement).toBe(area);
  }
  // Enter or Space on a button, and the shortcuts, click with no pointer: the focus stays.
  for (const button of buttons) {
    button.focus();
    button.click();
    expect(document.activeElement).toBe(button);
  }
  window.dispatchEvent(new KeyboardEvent("keydown", { key: "=", ctrlKey: true, cancelable: true }));
  expect(document.activeElement).toBe(buttons[3]);

  // The slider: given back when the drag ends (wherever the pointer is then), not while it moves.
  const slider = control(".office-zoom-slider") as HTMLInputElement;
  slider.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  slider.focus();
  slider.value = "80"; slider.dispatchEvent(new Event("input"));
  expect(document.activeElement).toBe(slider);
  window.dispatchEvent(new PointerEvent("pointerup"));
  expect(document.activeElement).toBe(area);
  // Arrow keys on the slider keep it focused; a later pointerup elsewhere is not the slider's.
  slider.focus();
  slider.value = "60"; slider.dispatchEvent(new Event("input"));
  window.dispatchEvent(new PointerEvent("pointerup"));
  expect(document.activeElement).toBe(slider);
  // A drag the system cancels gives it back too.
  slider.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  window.dispatchEvent(new PointerEvent("pointercancel"));
  expect(document.activeElement).toBe(area);
});

test("Ctrl+wheel zooms around the pointer; the buttons and slider give no pointer", () => {
  const area = document.createElement("div");
  const applied: [number, unknown][] = [];
  const bar = officeStatusBar(area, (s, anchor) => applied.push([s, anchor]));
  document.body.append(area, bar.element);
  // happy-dom's WheelEvent leaves out the modifier and the position.
  const wheel = (ctrlKey: boolean) => {
    const event = new WheelEvent("wheel", { deltaY: -100, cancelable: true });
    for (const [key, value] of Object.entries({ ctrlKey, clientX: 120, clientY: 80 })) Object.defineProperty(event, key, { value });
    area.dispatchEvent(event);
    return event;
  };
  wheel(false);
  expect(applied).toEqual([]); // no Ctrl: the page scrolls instead
  const event = wheel(true);
  expect(event.defaultPrevented).toBe(true);
  expect(applied.at(-1)![0]).toBeCloseTo(Math.exp(0.2), 10);
  expect(applied.at(-1)![1]).toEqual({ x: 120, y: 80 });
  bar.element.querySelector<HTMLButtonElement>('[aria-label="확대"]')!.click();
  expect(applied.at(-1)![1]).toBeUndefined();
});
