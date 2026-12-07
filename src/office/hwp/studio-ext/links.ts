// The studio follows a web link by opening about:blank in a new window, cutting `opener`, and then
// navigating it (engine/input-handler-hyperlink.ts, ui/hyperlink-dialog.ts). Inside the app that would
// be a webview window, so the shim hands that window a stand-in whose navigation goes to `open`
// instead. Which schemes may open is the app's decision, not this file's.

/** A window that is never shown: assigning or replacing its location hands the address to `open`. */
function pendingWindow(open: (href: string) => void): Window {
  const location = {
    get href() {
      return "about:blank";
    },
    set href(href: string) {
      open(String(href));
    },
    replace(href: string | URL) {
      open(String(href));
    },
  };
  return { opener: null, location } as unknown as Window;
}

/** Replaces `win.open` for about:blank; other addresses go to the original. Returns the undo. */
export function installLinkShim(win: Window, open: (href: string) => void): () => void {
  const original = win.open;
  win.open = (...args: Parameters<Window["open"]>) =>
    String(args[0]) === "about:blank" ? pendingWindow(open) : original.apply(win, args);
  return () => {
    win.open = original;
  };
}
