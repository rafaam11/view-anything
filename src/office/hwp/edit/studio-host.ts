// The app's side of the embedded rhwp-studio: the iframe, the embed protocol's connect handshake and
// request port, and the host object the studio extension leaves on the iframe's window. The protocol
// is the vendored runtime's (vendor/rhwp/rhwp-studio/src/embed/runtime.ts and protocol.ts).
import type { ThemeMode } from "../../../theme";
import {
  errorMessage, HWP_EDIT_CLOSED, HWP_FRAME_TITLE, HWP_STUDIO_FAILED, HWP_STUDIO_LOAD, HWP_STUDIO_NO_HOST, HWP_STUDIO_REJECTED,
  HWP_STUDIO_TIMEOUT,
} from "../../../ui/strings";
import type { VaHost, VaHostHandler, VaStudioWindow } from "../studio-ext/contract";

const PROTOCOL_VERSION = 1;
/** The capabilities the app asks for, in the runtime's order. */
const CAPABILITIES = [
  "transferable-array-buffer",
  "notify-saved-v1",
  "automation-v1",
  "chrome-v1",
  "document-change-events-v1",
  "command-error-v1",
];
const SETTINGS_KEY = "rhwp-settings";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function studioUrl(wasmUrl: string): string {
  return `/hwp-studio/index.html?chrome=embed&lang=ko&wasm=${encodeURIComponent(wasmUrl)}`;
}

function readSettings(raw: string | null): Record<string, unknown> | null {
  try {
    const value: unknown = raw === null ? null : JSON.parse(raw);
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Puts the app's theme into the studio's saved settings before the frame loads, so the studio's
 * first paint already matches. Shares the app's localStorage: only the theme mode changes.
 */
export function seedStudioTheme(storage: Storage, mode: ThemeMode): void {
  try {
    const saved = readSettings(storage.getItem(SETTINGS_KEY));
    const theme = isRecord(saved?.theme) ? saved.theme : {};
    const settings = saved
      ? { ...saved, theme: { skin: "default", skinChosen: false, ...theme, mode } }
      : { version: 1, theme: { mode, skin: "default", skinChosen: false } };
    storage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Storage refused: the studio starts in its own saved mode until watchTheme passes the app's.
  }
}

export function createStudioFrame(url: string): HTMLIFrameElement {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-modals");
  frame.title = HWP_FRAME_TITLE;
  frame.src = url;
  return frame;
}

export type StudioConnectReason = "timeout" | "load" | "rejected" | "no-host";

export class StudioConnectError extends Error {
  constructor(
    readonly reason: StudioConnectReason,
    detail: string,
  ) {
    super(detail);
  }
}

/**
 * An error response from the studio: its code (RPC_ERROR, UNSUPPORTED_CAPABILITY, …) and message.
 * The client's own codes: TIMEOUT (no answer in time), CLOSED (the port is closed), SEND (the
 * request could not be posted).
 */
export class RpcError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const CONNECT_MESSAGES: Record<StudioConnectReason, string> = {
  timeout: HWP_STUDIO_TIMEOUT,
  load: HWP_STUDIO_LOAD,
  rejected: HWP_STUDIO_REJECTED,
  "no-host": HWP_STUDIO_NO_HOST,
};

/**
 * What an alert says for an error: a studio error in Korean by its reason or code, with its English
 * detail logged to the console only; any other error as its message.
 */
export function studioErrorMessage(e: unknown): string {
  let text: string;
  let kind: string;
  if (e instanceof StudioConnectError) {
    text = CONNECT_MESSAGES[e.reason];
    kind = e.reason;
  } else if (e instanceof RpcError) {
    text = e.code === "TIMEOUT" ? HWP_STUDIO_TIMEOUT : e.code === "CLOSED" ? HWP_EDIT_CLOSED : HWP_STUDIO_FAILED;
    kind = e.code;
  } else {
    return errorMessage(e);
  }
  console.warn(`hwp studio (${kind}): ${e.message}`);
  return text;
}

export interface HandshakeOptions {
  sessionId: string;
  retryMs: number;
  timeoutMs: number;
  origin: string;
  /** Ends the handshake early; it rejects with the signal's reason. */
  signal?: AbortSignal;
}

/**
 * Sends `rhwp-connect` with a fresh channel every `retryMs` until the studio answers on one of them.
 * The runtime starts listening only once the studio has loaded, so the early attempts go unanswered.
 * Resolves with the answered port; the others are closed.
 */
export function handshake(target: Window, o: HandshakeOptions): Promise<MessagePort> {
  return new Promise((resolve, reject) => {
    const { signal } = o;
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const tried: MessagePort[] = [];
    let settled = false;
    const finish = (port: MessagePort | null, error?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(retry);
      signal?.removeEventListener("abort", onAbort);
      for (const p of tried) {
        p.onmessage = null;
        if (p !== port) p.close();
      }
      if (port) resolve(port);
      else reject(error);
    };
    const onAbort = () => finish(null, signal?.reason);
    const attempt = () => {
      const { port1, port2 } = new MessageChannel();
      tried.push(port1);
      port1.onmessage = (e: MessageEvent) => {
        const m: unknown = e.data;
        if (!isRecord(m) || m.sessionId !== o.sessionId) return;
        if (m.type === "rhwp-connected") finish(port1);
        else if (m.type === "rhwp-connect-error") {
          const detail = isRecord(m.error) ? String(m.error.message) : "the studio refused the connection";
          finish(null, new StudioConnectError("rejected", detail));
        }
      };
      const connect = { type: "rhwp-connect", version: PROTOCOL_VERSION, sessionId: o.sessionId, capabilities: [...CAPABILITIES] };
      target.postMessage(connect, o.origin, [port2]);
    };
    const timer = setTimeout(
      () => finish(null, new StudioConnectError("timeout", `no answer in ${o.timeoutMs} ms`)),
      o.timeoutMs,
    );
    const retry = setInterval(attempt, o.retryMs);
    signal?.addEventListener("abort", onAbort);
    attempt();
  });
}

/**
 * How long a request waits for the studio's answer. None of the app's requests (ready, loadFile,
 * notifySaved) waits on the user, so no answer by then means none is coming.
 */
export const RPC_TIMEOUT_MS = 60_000;

type Pending = { resolve(value: unknown): void; reject(error: unknown): void };

/** Requests and events over the port the handshake answered on. */
export class RpcClient {
  private nextId = 1;
  private closed = false;
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(event: string, payload: unknown) => void>();

  constructor(
    private readonly port: MessagePort,
    private readonly sessionId: string,
  ) {
    port.onmessage = (e: MessageEvent) => this.receive(e.data);
  }

  /**
   * Rejects with RpcError TIMEOUT when the studio has not answered in `timeoutMs`, and with SEND when
   * the request cannot be posted; either way the call is let go of, and a late answer is ignored.
   */
  call<T>(method: string, params?: unknown, transfer: Transferable[] = [], timeoutMs = RPC_TIMEOUT_MS): Promise<T> {
    if (this.closed) return Promise.reject(new RpcError("CLOSED", "the studio connection is closed"));
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new RpcError("TIMEOUT", `no answer to ${method} in ${timeoutMs} ms`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => { clearTimeout(timer); resolve(value as T); },
        reject: (error) => { clearTimeout(timer); reject(error); },
      });
      const request = { type: "rhwp-request", version: PROTOCOL_VERSION, sessionId: this.sessionId, id, method, params };
      try {
        this.port.postMessage(request, transfer);
      } catch (e) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(new RpcError("SEND", `${method} could not be sent: ${errorMessage(e)}`));
      }
    });
  }

  onEvent(l: (event: string, payload: unknown) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /** Closes the port; pending and later calls reject with RpcError CLOSED. */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.port.onmessage = null;
    this.port.close();
    for (const call of this.pending.values()) call.reject(new RpcError("CLOSED", "the studio connection is closed"));
    this.pending.clear();
    this.listeners.clear();
  }

  private receive(m: unknown): void {
    if (!isRecord(m) || m.sessionId !== this.sessionId) return;
    if (m.type === "rhwp-response" && typeof m.id === "number") {
      const call = this.pending.get(m.id);
      if (!call) return;
      this.pending.delete(m.id);
      if (isRecord(m.error)) call.reject(new RpcError(String(m.error.code), String(m.error.message)));
      else call.resolve(m.result);
    } else if (m.type === "rhwp-event" && typeof m.event === "string") {
      for (const l of [...this.listeners]) l(m.event, m.payload);
    }
  }
}

export interface StudioConnection {
  frame: HTMLIFrameElement;
  rpc: RpcClient;
  host: VaHost;
  /** Takes the handler back from the studio, closes the port (pending calls reject) and removes the frame. */
  dispose(): void;
}

export interface ConnectOptions {
  wasmUrl: string;
  handler: VaHostHandler;
  timeoutMs?: number;
  retryMs?: number;
}

/**
 * Adds the studio frame to `container`, connects to its embed runtime and hands `handler` to the
 * app's extension inside it. On failure the frame is removed and the promise rejects with
 * StudioConnectError.
 */
export async function connectStudio(container: HTMLElement, o: ConnectOptions): Promise<StudioConnection> {
  const frame = createStudioFrame(studioUrl(o.wasmUrl));
  const failed = new AbortController();
  frame.addEventListener("error", () => failed.abort(new StudioConnectError("load", "the studio page failed to load")), {
    once: true,
  });
  container.append(frame);
  try {
    const win = frame.contentWindow;
    if (!win) throw new StudioConnectError("load", "the studio frame has no window");
    const sessionId = crypto.randomUUID();
    const port = await handshake(win, {
      sessionId,
      retryMs: o.retryMs ?? 200,
      timeoutMs: o.timeoutMs ?? 10_000,
      origin: location.origin,
      signal: failed.signal,
    });
    const host = (win as VaStudioWindow).rhwpStudio?.host;
    if (!host) {
      port.close();
      throw new StudioConnectError("no-host", "the studio has no app extension");
    }
    host.setHostHandler(o.handler);
    const rpc = new RpcClient(port, sessionId);
    return {
      frame,
      rpc,
      host,
      dispose() {
        // The handler goes first, while the frame's window is still attached.
        host.setHostHandler(null);
        rpc.close();
        frame.remove();
      },
    };
  } catch (e) {
    frame.remove();
    throw e;
  }
}

/** Passes the app's theme to the studio whenever `root`'s data-theme changes. Returns the stop. */
export function watchTheme(root: HTMLElement, host: Pick<VaHost, "setThemeMode">, mode: () => ThemeMode): () => void {
  const observer = new MutationObserver(() => host.setThemeMode(mode()));
  observer.observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  return () => observer.disconnect();
}
