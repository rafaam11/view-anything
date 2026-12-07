// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, test } from "vitest";
// @ts-expect-error plain .mjs script without type declarations
import { checkAppMarker, checkAssets, checkManifest, checkRuntime, checkStudio } from "../scripts/check-bundle.mjs";

/** Shape of a Vite 8 (rolldown) `dist/.vite/manifest.json`. */
function manifest(extra: Record<string, unknown> = {}, entryImports: string[] = ["_preload-helper.js"], mdImports: string[] = ["_preload-helper.js"]) {
  return {
    "index.html": {
      file: "assets/index-AAA.js",
      name: "index",
      src: "index.html",
      isEntry: true,
      imports: entryImports,
      dynamicImports: ["src/md/viewer.ts", "src/three/viewer.ts"],
      css: ["assets/index-AAA.css"],
    },
    "_preload-helper.js": { file: "assets/preload-helper-BBB.js", name: "preload-helper" },
    "src/md/viewer.ts": {
      file: "assets/viewer-CCC.js",
      name: "viewer",
      src: "src/md/viewer.ts",
      isDynamicEntry: true,
      imports: mdImports,
      dynamicImports: ["node_modules/mermaid/dist/mermaid.core.mjs"],
    },
    "node_modules/mermaid/dist/mermaid.core.mjs": {
      file: "assets/mermaid.core-DDD.js",
      src: "node_modules/mermaid/dist/mermaid.core.mjs",
      isDynamicEntry: true,
    },
    "src/three/viewer.ts": {
      file: "assets/viewer-EEE.js",
      name: "viewer",
      src: "src/three/viewer.ts",
      isDynamicEntry: true,
      imports: ["_three.module-FFF.js", "_preload-helper.js"],
      dynamicImports: ["node_modules/occt-import-js/dist/occt-import-js.js"],
    },
    "_three.module-FFF.js": { file: "assets/three.module-FFF.js", name: "three.module" },
    "node_modules/occt-import-js/dist/occt-import-js.js": {
      file: "assets/occt-import-js-GGG.js",
      src: "node_modules/occt-import-js/dist/occt-import-js.js",
      isDynamicEntry: true,
    },
    ...extra,
  };
}

test("passes when three and occt are only reachable through dynamic imports", () => {
  expect(checkManifest(manifest())).toEqual([]);
});

test("fails when the entry statically imports a three chunk", () => {
  const problems = checkManifest(manifest({}, ["_preload-helper.js", "_three.module-FFF.js"]));
  expect(problems.join("\n")).toMatch(/three\.module/);
});

test("fails when the md viewer reaches occt through a shared chunk", () => {
  const m = manifest(
    { "_shared-HHH.js": { file: "assets/shared-HHH.js", imports: ["node_modules/occt-import-js/dist/occt-import-js.js"] } },
    undefined,
    ["_preload-helper.js", "_shared-HHH.js"],
  );
  const problems = checkManifest(m);
  expect(problems.join("\n")).toMatch(/occt/);
  expect(problems.join("\n")).toMatch(/src\/md\/viewer\.ts/);
});

test("fails when the entry or md chunk is missing", () => {
  const m = manifest() as Record<string, unknown>;
  delete m["src/md/viewer.ts"];
  expect(checkManifest(m).join("\n")).toMatch(/md viewer/);
  const n = manifest() as Record<string, { isEntry?: boolean }>;
  delete n["index.html"].isEntry;
  expect(checkManifest(n).join("\n")).toMatch(/entry/);
});

test("rejects statically inlined updater and process plugin commands", () => {
  for (const code of ['invoke("plugin:updater|check")', 'invoke("plugin:process|restart")']) {
    expect(checkManifest(manifest(), () => code).length).toBeGreaterThan(0);
  }
});

test("fails when three is inlined into the entry chunk itself", () => {
  const code: Record<string, string> = { "assets/index-AAA.js": 'const R="186";window.__THREE__=R;' };
  const read = (f: string) => code[f] ?? "export{}";
  expect(checkManifest(manifest())).toEqual([]);
  expect(checkManifest(manifest(), read).join("\n")).toMatch(/index\.html.*__THREE__/);
});

test("fails when occt is inlined into a shared chunk of the md viewer", () => {
  const m = manifest({ "_lib-HHH.js": { file: "assets/lib-HHH.js" } }, undefined, ["_lib-HHH.js"]);
  const read = (f: string) => (f === "assets/lib-HHH.js" ? 'var f="occt-import-js.wasm";' : "export{}");
  expect(checkManifest(m, read).join("\n")).toMatch(/src\/md\/viewer\.ts.*occt-import-js\.wasm/);
});

test("code of dynamically imported chunks is not scanned", () => {
  const read = (f: string) => (f.startsWith("assets/three") || f.startsWith("assets/viewer-EEE") ? "window.__THREE__=1" : "export{}");
  expect(checkManifest(manifest(), read)).toEqual([]);
});

test("a reached chunk file that is missing is reported", () => {
  expect(checkManifest(manifest(), () => null).join("\n")).toMatch(/missing/);
});

test("fails when the entry chunk is over its size budget", () => {
  const big = "x".repeat(61 * 1024);
  const problems = checkManifest(manifest(), (f: string) => (f === "assets/index-AAA.js" ? big : "export{}"));
  expect(problems).toEqual([expect.stringContaining("over the 60 KiB budget")]);
});

test("fails when the md viewer chunk is over its size budget", () => {
  const big = "x".repeat(801 * 1024);
  const problems = checkManifest(manifest(), (f: string) => (f === "assets/viewer-CCC.js" ? big : "export{}"));
  expect(problems).toEqual([expect.stringContaining("over the 800 KiB budget")]);
});

test("other viewers may reach pdfjs but not three", () => {
  const m = manifest({
    "src/pdf/viewer.ts": { file: "assets/pdf-III.js", src: "src/pdf/viewer.ts", isDynamicEntry: true, imports: ["_pdfjs-JJJ.js"] },
    "_pdfjs-JJJ.js": { file: "assets/pdfjs-JJJ.js", name: "pdfjs" },
    "src/image/viewer.ts": { file: "assets/image-KKK.js", src: "src/image/viewer.ts", isDynamicEntry: true, imports: ["_three.module-FFF.js"] },
  });
  const problems = checkManifest(m, () => "export{}");
  expect(problems.some((p: string) => p.includes("src/image/viewer.ts") && p.includes("three"))).toBe(true);
  expect(problems.some((p: string) => p.includes("src/pdf/viewer.ts"))).toBe(false);
});


test("office libraries stay out of the entry and md chunks but may load in their viewer", () => {
  const m = manifest({
    "src/office/xlsx/viewer.ts": { file: "assets/viewer-LLL.js", src: "src/office/xlsx/viewer.ts", isDynamicEntry: true, imports: ["_jszip.min-MMM.js"] },
    "_jszip.min-MMM.js": { file: "assets/jszip.min-MMM.js", name: "jszip.min" },
  });
  expect(checkManifest(m, () => "export{}")).toEqual([]);
  const polluted = manifest({ "_jszip.min-MMM.js": { file: "assets/jszip.min-MMM.js", name: "jszip.min" } }, ["_jszip.min-MMM.js"]);
  expect(checkManifest(polluted, () => "export{}").join("\n")).toMatch(/index\.html statically reaches _jszip/);
  const inlined = (f: string) => (f === "assets/viewer-CCC.js" ? 'throw new Error("Corrupted zip : CRC32 mismatch")' : "export{}");
  expect(checkManifest(manifest(), inlined).join("\n")).toMatch(/src\/md\/viewer\.ts.*Corrupted zip/);
});


test("the text viewer chunk loads highlight.js lazily, never inlined", () => {
  const m = manifest({ "src/text/viewer.ts": { file: "assets/text-LLL.js", src: "src/text/viewer.ts", isDynamicEntry: true, imports: [] } });
  const inlined = checkManifest(m, (f: string) => (f === "assets/text-LLL.js" ? "e.highlightAuto=function(){}" : "export{}"));
  expect(inlined.some((p: string) => p.includes("src/text/viewer.ts") && p.includes("highlight"))).toBe(true);
  expect(checkManifest(m, (f: string) => (f === "assets/text-LLL.js" ? "hljs.registerLanguage(n, l)" : "export{}"))).toEqual([]);
});

/**
 * The hwp viewer as Vite emits it: its worker is an asset of the chunk, not an import, and the edit
 * mode is a chunk of its own that the viewer loads when asked.
 */
const hwpViewer = (imports: string[] = [], edit = true) => ({
  "src/office/hwp/viewer.ts": {
    file: "assets/viewer-NNN.js",
    src: "src/office/hwp/viewer.ts",
    isDynamicEntry: true,
    imports,
    dynamicImports: edit ? ["src/office/hwp/edit/edit-mode.ts"] : [],
    assets: ["assets/engine.worker-OOO.js"],
  },
  ...(edit
    ? {
        "src/office/hwp/edit/edit-mode.ts": {
          file: "assets/edit-mode-QQQ.js",
          src: "src/office/hwp/edit/edit-mode.ts",
          isDynamicEntry: true,
        },
      }
    : {}),
});

test("the hwp viewer reaches the engine only through its worker", () => {
  expect(checkManifest(manifest(hwpViewer()), () => "export{}")).toEqual([]);
  const linked = manifest({ ...hwpViewer(["_rhwp-PPP.js"]), "_rhwp-PPP.js": { file: "assets/rhwp-PPP.js", name: "rhwp" } });
  expect(checkManifest(linked, () => "export{}").join("\n")).toMatch(/src\/office\/hwp\/viewer\.ts statically reaches _rhwp/);
  const inlined = (f: string) => (f === "assets/viewer-NNN.js" ? "e.__wbg_hwpdocument_free(t,0)" : "export{}");
  expect(checkManifest(manifest(hwpViewer()), inlined).join("\n")).toMatch(/src\/office\/hwp\/viewer\.ts.*__wbg_hwpdocument_free/);
});

test("the hwp viewer loads its edit mode lazily, and the edit chunk is built", () => {
  const linked = manifest(hwpViewer(["src/office/hwp/edit/edit-mode.ts"]));
  expect(checkManifest(linked, () => "export{}").join("\n")).toMatch(
    /src\/office\/hwp\/viewer\.ts statically reaches src\/office\/hwp\/edit\/edit-mode\.ts/,
  );
  expect(checkManifest(manifest(hwpViewer([], false)), () => "export{}").join("\n")).toMatch(
    /hwp edit chunk \(src\/office\/hwp\/edit\/edit-mode\.ts\) not found/,
  );
});

test("the hwp engine stays out of the entry and md chunks", () => {
  const polluted = manifest({ "_rhwp-PPP.js": { file: "assets/rhwp-PPP.js", name: "rhwp" } }, ["_rhwp-PPP.js"]);
  expect(checkManifest(polluted, () => "export{}").join("\n")).toMatch(/index\.html statically reaches _rhwp/);
  const inlined = (f: string) => (f === "assets/viewer-CCC.js" ? "__wbg_hwpdocument_free" : "export{}");
  expect(checkManifest(manifest(), inlined).join("\n")).toMatch(/src\/md\/viewer\.ts.*__wbg_hwpdocument_free/);
});

test("the rhwp wasm is emitted exactly once when the hwp viewer is built", () => {
  expect(checkAssets(manifest(hwpViewer()), ["rhwp_bg-AAA.wasm", "index-AAA.js"])).toEqual([]);
  expect(checkAssets(manifest(hwpViewer()), ["rhwp_bg-AAA.wasm", "rhwp_bg-BBB.wasm"]).join("\n")).toMatch(/2 times/);
  expect(checkAssets(manifest(hwpViewer()), ["index-AAA.js"]).join("\n")).toMatch(/no rhwp_bg/);
  expect(checkAssets(manifest(), [])).toEqual([]);
});

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function runCli(m: Record<string, { file: string }>, code: Record<string, string> = {}, runtime: string | null = "(function(){})();", assets: string[] = []) {
  const root = mkdtempSync(join(tmpdir(), "va-bundle-"));
  dirs.push(root);
  if (runtime !== null) {
    mkdirSync(join(root, "build", "runtime"), { recursive: true });
    writeFileSync(join(root, "build", "runtime", "va-runtime.js"), runtime);
  }
  mkdirSync(join(root, "dist", ".vite"), { recursive: true });
  mkdirSync(join(root, "dist", "assets"), { recursive: true });
  writeFileSync(join(root, "dist", ".vite", "manifest.json"), JSON.stringify(m));
  for (const c of Object.values(m)) writeFileSync(join(root, "dist", c.file), code[c.file] ?? "export{}");
  for (const name of assets) writeFileSync(join(root, "dist", "assets", name), "");
  return spawnSync(process.execPath, [resolve(__dirname, "..", "scripts", "check-bundle.mjs")], {
    env: { ...process.env, VIEW_ANYTHING_ROOT: root },
    encoding: "utf8",
  });
}

test("cli exits 0 for a clean manifest and 1 for a polluted one", () => {
  expect(runCli(manifest()).status).toBe(0);
  const bad = runCli(manifest({}, ["_three.module-FFF.js"]));
  expect(bad.status).toBe(1);
  expect(bad.stderr).toMatch(/three/);
  const inlined = runCli(manifest(), { "assets/index-AAA.js": "window.__THREE__=1" });
  expect(inlined.status).toBe(1);
  expect(inlined.stderr).toMatch(/__THREE__/);
});

test("cli exits 1 when the rhwp wasm is emitted twice", () => {
  expect(runCli(manifest(hwpViewer()), {}, undefined, ["rhwp_bg-AAA.wasm"]).status).toBe(0);
  const twice = runCli(manifest(hwpViewer()), {}, undefined, ["rhwp_bg-AAA.wasm", "rhwp_bg-BBB.wasm"]);
  expect(twice.status).toBe(1);
  expect(twice.stderr).toMatch(/rhwp wasm is emitted 2 times/);
});

test("cli exits 1 when the manifest is missing", () => {
  const root = mkdtempSync(join(tmpdir(), "va-bundle-"));
  dirs.push(root);
  const r = spawnSync(process.execPath, [resolve(__dirname, "..", "scripts", "check-bundle.mjs")], {
    env: { ...process.env, VIEW_ANYTHING_ROOT: root },
    encoding: "utf8",
  });
  expect(r.status).toBe(1);
});

test("exported-HTML runtime: Tauri markers and module syntax are reported", () => {
  expect(checkRuntime("(function(){var a=1;})();")).toEqual([]);
  expect(checkRuntime('(function(){require("@tauri-apps/api")})();').join(" ")).toMatch(/Tauri/);
  expect(checkRuntime("(function(){window.__TAURI_INTERNALS__})();").join(" ")).toMatch(/Tauri/);
  expect(checkRuntime("import x from 'y';").join(" ")).toMatch(/module/);
  expect(checkRuntime("(function(){import.meta.url})();").join(" ")).toMatch(/module/);
});

test("cli fails when the runtime bundle is missing or uses Tauri", () => {
  const missing = runCli(manifest(), {}, null);
  expect(missing.status).toBe(1);
  expect(missing.stderr).toMatch(/va-runtime.js/);
  const tauri = runCli(manifest(), {}, "(function(){window.__TAURI__})();");
  expect(tauri.status).toBe(1);
  expect(tauri.stderr).toMatch(/Tauri/);
});

const studioFiles: Record<string, string> = {
  "index.html": "<html>",
  "assets/main-1.js": `x="va-studio-ext:1";u="https://cdn.jsdelivr.net/a"`,
};
const studioRead = (files: Record<string, string>) => (n: string) => files[n] ?? null;

test("checkStudio accepts a clean studio bundle", () => {
  expect(checkStudio(Object.keys(studioFiles), studioRead(studioFiles))).toEqual([]);
});

test("checkStudio rejects wasm, service workers and manifests", () => {
  const r = studioRead(studioFiles);
  const names = Object.keys(studioFiles);
  expect(checkStudio(["assets/rhwp_bg-1.wasm", ...names], r).join()).toMatch(/wasm/);
  expect(checkStudio(["sw.js", ...names], r).join()).toMatch(/sw\.js/);
  expect(checkStudio(["manifest.webmanifest", ...names], r).join()).toMatch(/webmanifest/);
});

test("checkStudio rejects foreign hosts, canvaskit and a missing marker", () => {
  const evil = { ...studioFiles, "assets/x.js": `fetch("https://evil.example.net/x")` };
  expect(checkStudio(Object.keys(evil), studioRead(evil)).join()).toMatch(/evil\.example\.net/);
  const kit = { ...studioFiles, "assets/x.js": `load("canvaskit.wasm")` };
  expect(checkStudio(Object.keys(kit), studioRead(kit)).join()).toMatch(/canvaskit/);
  const bare = { "index.html": "<html>", "assets/main-1.js": "x=1" };
  expect(checkStudio(Object.keys(bare), studioRead(bare)).join()).toMatch(/va-studio-ext:1/);
});

test("checkStudio ignores prose that is not a dotted host", () => {
  const prose = { ...studioFiles, "assets/x.js": 'msg="http://IP 주소"' };
  expect(checkStudio(Object.keys(prose), studioRead(prose))).toEqual([]);
});

test("checkAppMarker keeps the studio extension out of app chunks", () => {
  expect(checkAppMarker(["index-1.js"], () => "va-studio-ext:1").join()).toMatch(/studio-ext/);
  expect(checkAppMarker(["index-1.js"], () => "plain")).toEqual([]);
});
