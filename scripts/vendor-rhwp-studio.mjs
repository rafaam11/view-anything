// Usage: node scripts/vendor-rhwp-studio.mjs
// Rebuilds vendor/rhwp from upstream rhwp at a pinned commit, prunes it, then applies vendor/rhwp/patches/*.patch.
// vendor/rhwp/PATCH.md and vendor/rhwp/patches/ are never touched.
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const UPSTREAM_URL = "https://github.com/edwardkim/rhwp";
const COMMIT_PREFIX = "981ce66b";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR = join(ROOT, "vendor", "rhwp");
// Paths (inside upstream) that are checked out and copied. See isKept for what is pruned afterwards.
const SPARSE = ["/rhwp-studio/", "/rhwp-shared/", "/assets/fonts/", "/assets/licenses/", "/LICENSE", "/src/renderer/square_gradient.sksl"];
// Everything below is recreated on every run; PATCH.md and patches/ are not.
const GENERATED = ["rhwp-studio", "rhwp-shared", "assets", "src", "LICENSE", "UPSTREAM"];
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;

/** Whether an upstream-relative path (posix) belongs in the vendored tree. */
export function isKept(rel) {
  const parts = rel.split("/");
  const name = parts[parts.length - 1];
  if (/\.test\.[cm]?[jt]sx?$/.test(name)) return false;
  if (rel === "LICENSE" || rel === "src/renderer/square_gradient.sksl") return true;
  if (parts[0] === "assets") return parts[1] === "fonts" || parts[1] === "licenses";
  if (parts[0] === "rhwp-shared") return rel !== "rhwp-shared/package.json";
  if (parts[0] !== "rhwp-studio") return false;
  if (parts.length === 1) return true;
  if (["e2e", "tests"].includes(parts[1])) return false;
  // The AI assistant: the app's studio build defines __RHWP_AI__ false, so it is never loaded.
  if (parts[1] === "src" && parts[2] === "ai") return false;
  if (parts.length === 2 && (/^(?:package(?:-lock)?\.json|vite\.config\..+|tsconfig.*\.json)$/.test(name) ||
    ["cdp_screenshot.cjs", "hwpctl-test.html", "HOST_FONTS.md"].includes(name))) return false;
  if (parts[1] === "public" && parts[2] !== undefined) {
    if (parts[2] === "samples" || parts[2].startsWith("rhwp")) return false;
  }
  return true;
}

/** Relative imports that leave the vendored tree. Returns "<file> -> <specifier>" entries. */
export function escapingImports(files) {
  const found = [];
  const pattern = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+|\brequire\s*\(\s*)(['"])(\.{1,2}\/[^'"]*)\1/g;
  for (const [file, text] of Object.entries(files)) {
    for (const match of text.matchAll(pattern)) {
      const spec = match[2];
      const target = posix.normalize(posix.join(posix.dirname(file), spec.replace(/[?#].*$/, "")));
      if (target === "pkg/rhwp.js") continue; // the wasm glue is supplied by the app build
      if (target.startsWith("..") || !isKept(target)) found.push(`${file} -> ${spec}`);
    }
  }
  return found;
}

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "inherit"] });
}

function listKept(clone) {
  const entries = git(clone, "ls-tree", "-r", "-z", "HEAD").split("\0").filter(Boolean).map((line) => {
    const tab = line.indexOf("\t");
    const [mode, , sha] = line.slice(0, tab).split(" ");
    return { mode, sha, path: line.slice(tab + 1) };
  });
  const copies = new Map(); // vendored path -> upstream path
  for (const e of entries) {
    if (e.mode === "160000") continue;
    if (e.mode === "120000") {
      // Symlinks (public/fonts -> assets/fonts) become real directories, so Windows checkouts work.
      const prefix = posix.normalize(posix.join(posix.dirname(e.path), git(clone, "cat-file", "blob", e.sha).trim()));
      if (prefix.startsWith("..")) throw new Error(`symlink leaves the repository: ${e.path}`);
      for (const f of entries) {
        if (f.mode !== "120000" && f.path.startsWith(`${prefix}/`)) {
          const vendored = `${e.path}/${f.path.slice(prefix.length + 1)}`;
          if (isKept(vendored)) copies.set(vendored, f.path);
        }
      }
    } else if (isKept(e.path)) {
      copies.set(e.path, e.path);
    }
  }
  return copies;
}

function main() {
  const work = mkdtempSync(join(tmpdir(), "rhwp-vendor-"));
  try {
    const clone = join(work, "rhwp");
    // Blobless + sparse: the full upstream history is several GB, the needed tree is tens of MB.
    git(work, "clone", "--quiet", "--filter=blob:none", "--no-checkout", UPSTREAM_URL, clone);
    git(clone, "sparse-checkout", "set", "--no-cone", ...SPARSE);
    git(clone, "checkout", "--quiet", COMMIT_PREFIX);
    const sha = git(clone, "rev-parse", "HEAD").trim();
    if (!sha.startsWith(COMMIT_PREFIX)) throw new Error(`unexpected upstream commit ${sha}`);

    const copies = listKept(clone);
    for (const name of GENERATED) rmSync(join(VENDOR, name), { recursive: true, force: true });
    mkdirSync(VENDOR, { recursive: true });
    const sources = {};
    for (const [vendored, upstream] of [...copies].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const from = join(clone, ...upstream.split("/"));
      if (!existsSync(from)) throw new Error(`missing in checkout: ${upstream}`);
      const to = join(VENDOR, ...vendored.split("/"));
      mkdirSync(dirname(to), { recursive: true });
      cpSync(from, to);
    }
    writeFileSync(join(VENDOR, "UPSTREAM"), `${sha}\n`);

    const patchDir = join(VENDOR, "patches");
    const patches = existsSync(patchDir) ? readdirSync(patchDir).filter((n) => n.endsWith(".patch")).sort() : [];
    for (const patch of patches) {
      execFileSync("git", ["apply", "--whitespace=nowarn", `vendor/rhwp/patches/${patch}`], { cwd: ROOT, stdio: "inherit" });
    }

    for (const vendored of copies.keys()) {
      if (SOURCE_FILE.test(vendored)) sources[vendored] = readFileSync(join(VENDOR, ...vendored.split("/")), "utf8");
    }
    const escaped = escapingImports(sources);
    if (escaped.length > 0) {
      console.error(`imports leave the vendored tree:\n${escaped.join("\n")}`);
      process.exitCode = 1;
      return;
    }
    console.log(`vendored rhwp ${sha}: ${copies.size} files, ${patches.length} patches`);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
