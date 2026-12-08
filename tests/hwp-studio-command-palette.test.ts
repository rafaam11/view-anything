// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommandPalette } from "../vendor/rhwp/rhwp-studio/src/ui/command-palette";

const defs = [
  { id: "ext:ok", label: "Runnable" },
  { id: "ext:off", label: "Disabled" },
];

let dispatch: ReturnType<typeof vi.fn>;
let palette: CommandPalette;

const rows = () => [...document.querySelectorAll<HTMLElement>(".cp-item")];
const press = (key: string) =>
  document.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

beforeEach(() => {
  dispatch = vi.fn(() => true);
  const registry = {
    getAllIds: () => defs.map((d) => d.id),
    get: (id: string) => defs.find((d) => d.id === id),
  };
  const dispatcher = { isEnabled: (id: string) => id !== "ext:off", dispatch };
  // The fakes only carry what the palette calls.
  palette = new CommandPalette(registry as never, dispatcher as never);
  palette.open();
});

afterEach(() => {
  palette.close();
});

describe("command palette disabled rows", () => {
  it("marks disabled commands", () => {
    const [ok, off] = rows();
    expect(off.classList.contains("cp-item--disabled")).toBe(true);
    expect(off.getAttribute("aria-disabled")).toBe("true");
    expect(ok.classList.contains("cp-item--disabled")).toBe(false);
    expect(ok.hasAttribute("aria-disabled")).toBe(false);
  });

  it("enter on a disabled command does nothing", () => {
    press("ArrowDown");
    press("Enter");
    expect(dispatch).not.toHaveBeenCalled();
    expect(palette.isOpen()).toBe(true);
  });

  it("mousedown on a disabled command does nothing", () => {
    const event = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
    rows()[1].dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(dispatch).not.toHaveBeenCalled();
    expect(palette.isOpen()).toBe(true);
  });

  it("enter on an enabled command runs it", () => {
    press("Enter");
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch).toHaveBeenCalledWith("ext:ok");
    expect(palette.isOpen()).toBe(false);
  });
});
