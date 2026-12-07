// Maps the app's /hwp-studio/ URLs to files of the built studio (build/hwp-studio). Used by the dev
// server middleware in vite.config.ts; production serves the copy in dist/hwp-studio as app assets.
import { extname, join, resolve, sep } from "node:path";

const PREFIX = "/hwp-studio/";

const MIME = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".map": "application/json",
  ".txt": "text/plain",
  ".md": "text/markdown",
  ".pdf": "application/pdf",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".wasm": "application/wasm",
};

/**
 * The file under `root` that `urlPath` (a request URL, query allowed) names, or null when the URL is
 * not under /hwp-studio/ or could leave `root`. The path is percent-decoded before it is split, so
 * an encoded `..` or `/` is caught; `.`/`..`/empty segments, backslashes, colons (drive letters,
 * alternate data streams) and NUL are refused outright rather than normalized.
 */
export function resolveStudioFile(root, urlPath) {
  const path = urlPath.split(/[?#]/, 1)[0];
  if (!path.startsWith(PREFIX)) return null;
  let rest;
  try {
    rest = decodeURIComponent(path.slice(PREFIX.length));
  } catch {
    return null;
  }
  if (rest === "") rest = "index.html";
  if (/[\\:\0]/.test(rest)) return null;
  const segments = rest.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return null;
  const file = join(root, ...segments);
  const base = resolve(root);
  return resolve(file).startsWith(base.endsWith(sep) ? base : base + sep) ? file : null;
}

/** Content-Type for a studio file, by extension. */
export function studioMime(file) {
  return MIME[extname(file).toLowerCase()] ?? "application/octet-stream";
}
