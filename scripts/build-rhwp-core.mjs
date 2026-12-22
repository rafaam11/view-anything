// Usage: node scripts/build-rhwp-core.mjs [--source <dir>] [--check]
// Rebuilds vendor/rhwp-core/rhwp-core-<VERSION>.tgz: upstream rhwp at vendor/rhwp-core/UPSTREAM,
// plus vendor/rhwp-core/patches/*.patch, built with wasm-pack and packed like upstream's npm package.
//   --source <dir>  build from an existing upstream checkout that already has the patches applied
//                   (the engine worktree) instead of a fresh clone.
//   --check         clone and apply the patches only; build nothing.
// Needs git, Rust 1.93.1 with wasm32-unknown-unknown, wasm-pack 0.15.0, Python 3 and npm. Not run in CI.
// wasm bytes depend on the build machine's paths, so a rebuild elsewhere may not match the recorded SHA-256.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const VERSION = "0.9.1-va.1";
const UPSTREAM_URL = "https://github.com/edwardkim/rhwp";
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR = join(ROOT, "vendor", "rhwp-core");
// The upstream tree minus the multi-GB document corpora; the build reads mydocs/manual and mydocs/tech.
const SPARSE = ["/*", "!/pdf/", "!/samples/", "!/mydocs/", "/mydocs/manual/", "/mydocs/tech/"];
const WASM_PACK = "0.15.0";

/** The npm manifest upstream's scripts/prepare-npm.sh writes, with this build's version. */
export function packageManifest(version) {
  return {
    name: "@rhwp/core",
    version,
    description: "HWP/HWPX file parser and renderer — Rust + WebAssembly",
    type: "module",
    main: "rhwp.js",
    types: "rhwp.d.ts",
    files: ["rhwp_bg.wasm", "rhwp.js", "rhwp.d.ts", "rhwp_bg.wasm.d.ts", "README.md", "LICENSE", "notices/**"],
    keywords: ["hwp", "hwpx", "hml", "hancom", "hangul", "한글", "document", "parser", "renderer", "wasm", "webassembly", "rust"],
    repository: { type: "git", url: "git+https://github.com/edwardkim/rhwp.git" },
    homepage: "https://edwardkim.github.io/rhwp/",
    bugs: { url: "https://github.com/edwardkim/rhwp/issues" },
    funding: "https://github.com/sponsors/edwardkim",
    license: "MIT",
    author: "Edward Kim",
    sideEffects: ["./snippets/*"],
  };
}

export function patchNames() {
  const dir = join(VENDOR, "patches");
  return existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith(".patch")).sort() : [];
}

// npm is a .cmd script on Windows, which Node only starts through a shell; the other tools are executables.
function run(cwd, file, args) {
  execFileSync(file, args, { cwd, stdio: "inherit", shell: process.platform === "win32" && file === "npm" });
}

function git(cwd, ...args) {
  return execFileSync("git", ["-c", "core.autocrlf=false", ...args], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });
}

function checkout(work) {
  const sha = readFileSync(join(VENDOR, "UPSTREAM"), "utf8").trim();
  const clone = join(work, "rhwp");
  git(work, "clone", "--quiet", "--filter=blob:none", "--no-checkout", UPSTREAM_URL, clone);
  git(clone, "sparse-checkout", "set", "--no-cone", ...SPARSE);
  git(clone, "checkout", "--quiet", "--detach", sha);
  for (const patch of patchNames()) {
    git(clone, "apply", "--whitespace=nowarn", join(VENDOR, "patches", patch));
  }
  return clone;
}

function build(source) {
  const version = execFileSync("wasm-pack", ["--version"], { encoding: "utf8" }).trim();
  if (!version.endsWith(WASM_PACK)) throw new Error(`wasm-pack ${WASM_PACK} required, found ${version}`);
  if (process.platform === "win32") {
    run(source, "powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "scripts/wasm-pack-locked.ps1", "--target", "web", "--release"]);
  } else {
    run(source, "bash", ["scripts/wasm-pack-locked.sh", "--target", "web", "--release"]);
  }
  const pkg = join(source, "pkg");
  writeFileSync(join(pkg, "package.json"), `${JSON.stringify(packageManifest(VERSION), null, 2)}\n`);
  copyFileSync(join(source, "npm", "README.md"), join(pkg, "README.md"));
  rmSync(join(pkg, "notices"), { recursive: true, force: true });
  run(source, process.platform === "win32" ? "python" : "python3", ["-I", "scripts/prepare_release_notices.py", join(pkg, "notices")]);
  run(pkg, "npm", ["pack"]);
  const tgz = join(VENDOR, `rhwp-core-${VERSION}.tgz`);
  copyFileSync(join(pkg, `rhwp-core-${VERSION}.tgz`), tgz);
  rmSync(join(pkg, `rhwp-core-${VERSION}.tgz`));
  const sha256 = createHash("sha256").update(readFileSync(tgz)).digest("hex");
  console.log(`${tgz}\nsha256 ${sha256}`);
  if (!readFileSync(join(VENDOR, "PATCH.md"), "utf8").includes(sha256)) {
    console.warn("PATCH.md does not record this SHA-256: update it if this build is the one to ship.");
  }
}

function main() {
  const args = process.argv.slice(2);
  const at = args.indexOf("--source");
  if (at >= 0) {
    const source = args[at + 1];
    if (!source || source.startsWith("--")) throw new Error("--source needs a directory");
    build(resolve(source));
    return;
  }
  const work = mkdtempSync(join(tmpdir(), "rhwp-core-"));
  try {
    const clone = checkout(work);
    console.log(`applied ${patchNames().length} patches to ${git(clone, "rev-parse", "HEAD").trim()}`);
    if (!args.includes("--check")) build(clone);
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
