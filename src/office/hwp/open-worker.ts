// Starts the HWP engine worker on a document. The read view gets the worker from here, again after
// edit mode ends or fails to start.
import { errorMessage } from "../../ui/strings";
import type { FailureCode, FromWorker, PageSize, ToWorker } from "./protocol";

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

/** An open that took longer than it was given. */
export const ENGINE_TIMEOUT = (ms: number) => `문서 엔진이 ${Math.round(ms / 1000)}초 안에 문서를 열지 못했습니다.`;

/**
 * Starts the worker and opens the document in it; the worker is terminated when that fails, or when
 * it has not opened the document in `timeoutMs` (no limit when not given).
 * `bytes` is transferred to the worker, so the caller keeps no use of it.
 */
export async function openInWorker(bytes: ArrayBuffer, timeoutMs?: number): Promise<{ worker: Worker; sizes: PageSize[] }> {
  let worker: Worker;
  try {
    worker = new Worker(new URL("./engine.worker.ts", import.meta.url), { type: "module" });
  } catch (e) {
    throw new Error(failureMessage("engine", errorMessage(e)));
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const opened = new Promise<PageSize[]>((resolve, reject) => {
    if (timeoutMs !== undefined) timer = setTimeout(() => reject(new Error(ENGINE_TIMEOUT(timeoutMs))), timeoutMs);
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
  try {
    worker.postMessage({ type: "open", bytes } satisfies ToWorker, [bytes]);
    return { worker, sizes: await opened };
  } catch (e) {
    worker.terminate();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
