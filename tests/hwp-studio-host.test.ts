// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import {
  connectStudio,
  createStudioFrame,
  handshake,
  RpcClient,
  RpcError,
  StudioConnectError,
  seedStudioTheme,
  studioUrl,
  watchTheme,
} from "../src/office/hwp/edit/studio-host";
import type { ThemeMode } from "../src/theme";

const CAPABILITIES = [
  "transferable-array-buffer",
  "notify-saved-v1",
  "automation-v1",
  "chrome-v1",
  "document-change-events-v1",
  "command-error-v1",
];

const open: MessagePort[] = [];

/** A MessageChannel whose ports are closed after the test. */
function channel(): MessageChannel {
  const ch = new MessageChannel();
  open.push(ch.port1, ch.port2);
  return ch;
}

type Message = Record<string, unknown>;

/** Stands in for the studio window: records each connect attempt and may answer on its port. */
function fakeTarget(answer: (message: Message, attempt: number) => Message | null) {
  const sent: [unknown, string][] = [];
  const ports: MessagePort[] = [];
  const target = {
    postMessage(message: Message, origin: string, transfer: Transferable[]) {
      sent.push([message, origin]);
      const port = transfer[0] as MessagePort;
      ports.push(port);
      open.push(port);
      const reply = answer(message, sent.length);
      if (reply) port.postMessage(reply);
    },
  };
  return { target: target as unknown as Window, sent, ports };
}

const connected = (m: Message): Message => ({ type: "rhwp-connected", version: 1, sessionId: m.sessionId, capabilities: CAPABILITIES });

const failure = (p: Promise<unknown>) => p.then(() => null, (e: unknown) => e);

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const port of open.splice(0)) port.close();
  localStorage.clear();
  document.body.replaceChildren();
});

test("studioUrl points at the embedded studio with the app's wasm", () => {
  expect(studioUrl("/assets/rhwp_bg-1.wasm")).toBe(
    "/hwp-studio/index.html?chrome=embed&lang=ko&wasm=%2Fassets%2Frhwp_bg-1.wasm",
  );
});

test("seedStudioTheme writes the mode into the studio settings", () => {
  seedStudioTheme(localStorage, "dark");
  expect(JSON.parse(localStorage.getItem("rhwp-settings") ?? "null")).toEqual({
    version: 1,
    theme: { mode: "dark", skin: "default", skinChosen: false },
  });
});

test("seedStudioTheme changes only the mode of existing settings", () => {
  localStorage.setItem(
    "rhwp-settings",
    JSON.stringify({ version: 1, theme: { mode: "light", skin: "x", skinChosen: true }, other: 1 }),
  );
  seedStudioTheme(localStorage, "dark");
  expect(JSON.parse(localStorage.getItem("rhwp-settings") ?? "null")).toEqual({
    version: 1,
    theme: { mode: "dark", skin: "x", skinChosen: true },
    other: 1,
  });
});

test("seedStudioTheme replaces broken settings", () => {
  for (const broken of ["{", "null", "[1]", '"x"']) {
    localStorage.setItem("rhwp-settings", broken);
    seedStudioTheme(localStorage, "light");
    expect(JSON.parse(localStorage.getItem("rhwp-settings") ?? "null")).toEqual({
      version: 1,
      theme: { mode: "light", skin: "default", skinChosen: false },
    });
  }
});

test("seedStudioTheme does not throw when storage refuses", () => {
  const storage = {
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  } as unknown as Storage;
  expect(() => seedStudioTheme(storage, "dark")).not.toThrow();
});

test("createStudioFrame sandboxes and names the frame", () => {
  const u = studioUrl("/w.wasm");
  const frame = createStudioFrame(u);
  expect(frame.getAttribute("sandbox")).toBe("allow-scripts allow-same-origin allow-modals");
  expect(frame.title).toBe("한글 편집");
  expect(frame.getAttribute("src")).toBe(u);
});

test("handshake retries with a fresh channel until the studio answers", async () => {
  const { target, sent, ports } = fakeTarget((m, attempt) => (attempt === 2 ? connected(m) : null));
  const port = await handshake(target, { sessionId: "s", retryMs: 5, timeoutMs: 2000, origin: location.origin });
  open.push(port);
  expect(sent[0]).toEqual([
    { type: "rhwp-connect", version: 1, sessionId: "s", capabilities: CAPABILITIES },
    location.origin,
  ]);
  expect(sent.length).toBeGreaterThanOrEqual(2);
  expect(ports[0]).not.toBe(ports[1]);
  // The port handed back is the one entangled with the second attempt's.
  const received = new Promise((resolve) => {
    ports[1].onmessage = (e) => resolve(e.data);
  });
  port.postMessage("ping");
  expect(await received).toBe("ping");
});

test("handshake times out when the studio never answers", async () => {
  vi.useFakeTimers();
  const { target, sent } = fakeTarget(() => null);
  const result = failure(handshake(target, { sessionId: "s", retryMs: 200, timeoutMs: 10_000, origin: location.origin }));
  await vi.advanceTimersByTimeAsync(10_000);
  const e = await result;
  expect(e).toBeInstanceOf(StudioConnectError);
  expect((e as StudioConnectError).reason).toBe("timeout");
  expect(sent.length).toBeGreaterThan(1);
  const attempts = sent.length;
  await vi.advanceTimersByTimeAsync(1000);
  expect(sent.length).toBe(attempts);
});

test("handshake fails when the studio rejects the connection", async () => {
  const { target } = fakeTarget((m) => ({
    type: "rhwp-connect-error",
    version: 1,
    sessionId: m.sessionId,
    error: { code: "UNSUPPORTED_CAPABILITY", message: "필수 embed capability를 지원하지 않습니다." },
  }));
  const e = await failure(handshake(target, { sessionId: "s", retryMs: 5, timeoutMs: 2000, origin: location.origin }));
  expect(e).toBeInstanceOf(StudioConnectError);
  expect((e as StudioConnectError).reason).toBe("rejected");
});

test("handshake ignores answers for another session", async () => {
  const { target } = fakeTarget(() => ({ type: "rhwp-connected", version: 1, sessionId: "other" }));
  const e = await failure(handshake(target, { sessionId: "s", retryMs: 5, timeoutMs: 100, origin: location.origin }));
  expect((e as StudioConnectError).reason).toBe("timeout");
});

/** The studio end of an RpcClient: answers each request with reply(request). */
function rpcPair(reply: (request: Message, port: MessagePort) => void) {
  const ch = channel();
  const requests: Message[] = [];
  ch.port2.onmessage = (e) => {
    requests.push(e.data);
    reply(e.data, ch.port2);
  };
  return { rpc: new RpcClient(ch.port1, "s"), requests, studio: ch.port2 };
}

const response = (request: Message, body: Message): Message => ({
  type: "rhwp-response",
  version: 1,
  sessionId: "s",
  id: request.id,
  ...body,
});

test("RpcClient sends numbered requests and returns results", async () => {
  const { rpc, requests } = rpcPair((r, port) => port.postMessage(response(r, { result: { pageCount: 2 } })));
  const params = { data: new Uint8Array([1]), fileName: "a.hwp", skipUnsavedGuard: true, suppressDialogs: true };
  expect(await rpc.call("loadFile", params)).toEqual({ pageCount: 2 });
  await rpc.call("ready");
  expect(requests[0]).toEqual({ type: "rhwp-request", version: 1, sessionId: "s", id: 1, method: "loadFile", params });
  expect(requests[1]).toMatchObject({ type: "rhwp-request", sessionId: "s", id: 2, method: "ready" });
});

test("RpcClient transfers what it is given", async () => {
  const { rpc } = rpcPair((r, port) => port.postMessage(response(r, { result: true })));
  const data = new ArrayBuffer(8);
  await rpc.call("loadFile", { data, fileName: "a.hwp" }, [data]);
  expect(data.byteLength).toBe(0);
});

test("RpcClient turns error responses into RpcError", async () => {
  const { rpc } = rpcPair((r, port) => port.postMessage(response(r, { error: { code: "RPC_ERROR", message: "문서 열기가 취소되었습니다." } })));
  const e = await failure(rpc.call("loadFile", {}));
  expect(e).toBeInstanceOf(RpcError);
  expect(e).toMatchObject({ code: "RPC_ERROR", message: "문서 열기가 취소되었습니다." });
});

test("RpcClient ignores responses for another session", async () => {
  const { rpc } = rpcPair((r, port) => {
    port.postMessage({ ...response(r, { result: "wrong" }), sessionId: "other" });
    port.postMessage(response(r, { result: "right" }));
  });
  expect(await rpc.call("ready")).toBe("right");
});

test("RpcClient passes events of its session to listeners", async () => {
  const { rpc, studio } = rpcPair(() => {});
  const listener = vi.fn();
  const off = rpc.onEvent(listener);
  const payload = { revision: 3 };
  studio.postMessage({ type: "rhwp-event", version: 1, sessionId: "other", event: "documentChanged", payload: {} });
  studio.postMessage({ type: "rhwp-event", version: 1, sessionId: "s", event: "documentChanged", payload });
  await vi.waitFor(() => expect(listener).toHaveBeenCalledWith("documentChanged", payload));
  expect(listener).toHaveBeenCalledTimes(1);
  off();
  studio.postMessage({ type: "rhwp-event", version: 1, sessionId: "s", event: "documentChanged", payload });
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(listener).toHaveBeenCalledTimes(1);
});

test("RpcClient.close rejects pending and later calls", async () => {
  const { rpc } = rpcPair(() => {});
  const pending = failure(rpc.call("ready"));
  rpc.close();
  expect(await pending).toBeInstanceOf(RpcError);
  expect(await failure(rpc.call("ready"))).toBeInstanceOf(RpcError);
});

/** A studio window for connectStudio; the iframe reports it as its contentWindow. */
function studioWindow(o: { answer: boolean; host?: unknown }) {
  const { target } = fakeTarget((m) => (o.answer ? connected(m) : null));
  const win = Object.assign(target, o.host ? { rhwpStudio: { host: o.host } } : {});
  vi.spyOn(HTMLIFrameElement.prototype, "contentWindow", "get").mockReturnValue(win);
  return win;
}

const handler = { run: vi.fn(), appKey: vi.fn(), openExternal: vi.fn(), disabledReason: () => null };

test("connectStudio fails with load and removes the frame when the frame fails to load", async () => {
  studioWindow({ answer: false });
  const container = document.createElement("div");
  const result = failure(connectStudio(container, { wasmUrl: "/w.wasm", handler, timeoutMs: 5000, retryMs: 5 }));
  const frame = container.querySelector("iframe");
  expect(frame).not.toBeNull();
  frame?.dispatchEvent(new Event("error"));
  const e = await result;
  expect(e).toBeInstanceOf(StudioConnectError);
  expect((e as StudioConnectError).reason).toBe("load");
  expect(container.querySelector("iframe")).toBeNull();
});

test("connectStudio fails with timeout and removes the frame when the studio is silent", async () => {
  studioWindow({ answer: false });
  const container = document.createElement("div");
  const e = await failure(connectStudio(container, { wasmUrl: "/w.wasm", handler, timeoutMs: 50, retryMs: 5 }));
  expect((e as StudioConnectError).reason).toBe("timeout");
  expect(container.querySelector("iframe")).toBeNull();
});

test("connectStudio fails with no-host when the studio has no app extension", async () => {
  studioWindow({ answer: true });
  const container = document.createElement("div");
  const e = await failure(connectStudio(container, { wasmUrl: "/w.wasm", handler, timeoutMs: 5000, retryMs: 5 }));
  expect(e).toBeInstanceOf(StudioConnectError);
  expect((e as StudioConnectError).reason).toBe("no-host");
  expect(container.querySelector("iframe")).toBeNull();
});

test("connectStudio hands the handler to the studio host and dispose undoes it", async () => {
  const host = { setHostHandler: vi.fn() };
  studioWindow({ answer: true, host });
  const container = document.createElement("div");
  const conn = await connectStudio(container, { wasmUrl: "/assets/w.wasm", handler, timeoutMs: 5000, retryMs: 5 });
  expect(conn.frame.parentElement).toBe(container);
  expect(conn.frame.getAttribute("src")).toBe(studioUrl("/assets/w.wasm"));
  expect(conn.host).toBe(host);
  expect(host.setHostHandler).toHaveBeenCalledWith(handler);
  expect(conn.rpc).toBeInstanceOf(RpcClient);

  const pending = failure(conn.rpc.call("ready"));
  conn.dispose();
  expect(host.setHostHandler).toHaveBeenLastCalledWith(null);
  expect(container.querySelector("iframe")).toBeNull();
  expect(await pending).toBeInstanceOf(RpcError);
});

test("watchTheme passes theme changes to the studio", async () => {
  const root = document.createElement("div");
  const host = { setThemeMode: vi.fn() };
  let mode: ThemeMode = "light";
  const stop = watchTheme(root, host, () => mode);
  mode = "dark";
  root.dataset.theme = "dark";
  await vi.waitFor(() => expect(host.setThemeMode).toHaveBeenCalledWith("dark"));
  stop();
  mode = "light";
  root.dataset.theme = "light";
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(host.setThemeMode).toHaveBeenCalledTimes(1);
});
