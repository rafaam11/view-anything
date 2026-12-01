// HWP engine worker: one per viewer window. Holds the document and the wasm heap off the UI
// thread; the viewer terminates it when the window goes, which frees both.
import wasmUrl from "@rhwp/core/rhwp_bg.wasm?url";
import { failureOf, openDocument, startEngine, type HwpPages } from "./engine";
import type { FromWorker, ToWorker } from "./protocol";

// tsconfig only has the DOM lib; describe the bits of DedicatedWorkerGlobalScope used here.
interface WorkerScope {
  postMessage(message: FromWorker): void;
  addEventListener(type: "message", listener: (e: MessageEvent<ToWorker>) => void): void;
}
const scope = self as unknown as WorkerScope;
const post = (message: FromWorker) => scope.postMessage(message);

const ready = startEngine(wasmUrl);
// Handled per message below; this keeps an early failure from being reported as unhandled.
ready.catch(() => {});
let doc: HwpPages | null = null;
let queue = Promise.resolve();

scope.addEventListener("message", e => {
  const message = e.data;
  queue = queue.then(() => handle(message));
});

async function handle(message: ToWorker): Promise<void> {
  try {
    await ready;
  } catch (e) {
    post({ type: "failed", ...failureOf(e) });
    return;
  }
  if (message.type === "open") {
    try {
      doc?.close();
      doc = openDocument(new Uint8Array(message.bytes));
      post({ type: "opened", format: doc.format, pages: doc.pages });
    } catch (e) {
      doc = null;
      post({ type: "failed", ...failureOf(e) });
    }
    return;
  }
  if (message.type === "text") {
    try {
      if (!doc) throw new Error("문서가 열려 있지 않습니다.");
      post({ type: "text", text: doc.text() });
    } catch (e) {
      post({ type: "text-failed", detail: failureOf(e).detail });
    }
    return;
  }
  const page = message.page;
  try {
    if (!doc) throw new Error("문서가 열려 있지 않습니다.");
    post({ type: "page", page, ...doc.render(page) });
  } catch (e) {
    post({ type: "failed", code: "render", detail: failureOf(e).detail, page });
  }
}
