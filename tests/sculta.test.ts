import { expect, test, vi } from "vitest";
import { Preview } from "../src/sculta/preview";
import { highlightHtml } from "../src/text/highlight";
import { resolveViewer } from "../src/registry";
import { isThreeD } from "../src/three/formats";

test("Sculta has an independent viewer and escaped syntax highlighting", async () => {
  expect(resolveViewer("MODEL.SCULTA")).toBeTruthy();
  expect(isThreeD("model.sculta")).toBe(false);
  const html = await highlightHtml('a = box(2,3,4) # <img>', "sculta");
  expect(html).toContain("hljs-built_in");
  expect(html).toContain("&lt;img&gt;");
});

test("debounce, cancel stale CLI work and retain only latest results", async () => {
  vi.useFakeTimers();
  try {
    let finish!: (data: ArrayBuffer) => void;
    const late = new Promise<ArrayBuffer>(resolve => { finish = resolve; });
    const data = new ArrayBuffer(2);
    const api = {
      generate: vi.fn(async (code: string) => code === "old" ? late : data),
      replace: vi.fn(async () => {}), cancel: vi.fn(), complete: vi.fn(),
    };
    const preview = new Preview(api);
    preview.schedule("old");
    await vi.advanceTimersByTimeAsync(0);
    preview.schedule("partial", 500);
    preview.schedule("new", 500);
    await vi.advanceTimersByTimeAsync(499);
    expect(api.generate).toHaveBeenCalledTimes(1);
    expect(api.cancel).toHaveBeenCalledWith(3);
    await vi.advanceTimersByTimeAsync(1);
    finish(new ArrayBuffer(1));
    await vi.runAllTimersAsync();
    expect(api.replace).toHaveBeenCalledExactlyOnceWith(data, expect.any(AbortSignal));
    expect(api.complete).toHaveBeenCalledOnce();
    api.generate.mockRejectedValueOnce(new Error("line 1"));
    preview.schedule("bad");
    await vi.runAllTimersAsync();
    expect(api.replace).toHaveBeenCalledOnce();
    expect(api.complete).toHaveBeenLastCalledWith(new Error("line 1"));
  } finally { vi.useRealTimers(); }
});
