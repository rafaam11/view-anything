// Builds the vendored rhwp-studio (vendor/rhwp/rhwp-studio, the hwp editor) into build/hwp-studio.
// The app serves it at /hwp-studio/: the dev server from build/hwp-studio (hwpStudio() in
// vite.config.ts), the app build from a copy in dist/hwp-studio. `build` and `predev` run this
// first (`npm run build:studio`). The studio gets the app's one rhwp wasm through `?wasm=` (vendor
// patch 02), so the wasm files this build emits are deleted; CanvasKit, hwpctrl and the AI
// assistant are left out.
import { readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";

const slashes = (path: string) => path.replaceAll("\\", "/");
const here = slashes(fileURLToPath(new URL(".", import.meta.url)));
const root = `${here}vendor/rhwp/rhwp-studio`;
const outDir = `${here}build/hwp-studio`;
const rendererStub = `${here}scripts/studio-stubs/renderer-stub.ts`;
const emptyStub = `${here}scripts/studio-stubs/empty-stub.ts`;

/** Replaces the CanvasKit renderer and the packages that are not installed with stubs. */
function stubs(): Plugin {
  return {
    name: "va-studio-stubs",
    enforce: "pre",
    resolveId(id) {
      if (/(^|\/)canvaskit-renderer(\.ts)?$/.test(id)) return rendererStub;
      if (id === "@rhwp/hwpctrl/studio-plugin" || /^@anthropic-ai\//.test(id)) return emptyStub;
      return null;
    },
  };
}

/** Deletes every emitted .wasm: the app ships rhwp_bg*.wasm once, in dist/assets. */
function dropWasm(): Plugin {
  return {
    name: "va-studio-drop-wasm",
    apply: "build",
    closeBundle() {
      for (const entry of readdirSync(outDir, { recursive: true, withFileTypes: true })) {
        if (entry.isFile() && entry.name.endsWith(".wasm")) rmSync(join(entry.parentPath, entry.name));
      }
    },
  };
}

export default defineConfig({
  root,
  base: "/hwp-studio/",
  publicDir: `${root}/public`,
  clearScreen: false,
  define: {
    __APP_VERSION__: JSON.stringify("0.9.1"),
    __RHWP_DISABLE_EXTERNAL_WEBFONTS__: "true",
    __RHWP_HWPCTRL__: "false",
    __RHWP_AI__: "false",
  },
  resolve: {
    alias: [
      { find: /^@\//, replacement: `${root}/src/` },
      { find: "@wasm/rhwp.js", replacement: "@rhwp/core/rhwp.js" },
      { find: /^@wasm\//, replacement: "@rhwp/core/" },
      { find: "@va-studio-ext", replacement: `${here}src/office/hwp/studio-ext/index.ts` },
      // rhwp-shared/pdf/import-worker.js imports the wasm glue from upstream's pkg/ folder.
      { find: /^(\.\.\/)+pkg\/rhwp\.js$/, replacement: "@rhwp/core/rhwp.js" },
    ],
  },
  plugins: [stubs(), dropWasm()],
  worker: {
    format: "es" as const,
    plugins: () => [stubs()],
  },
  build: {
    outDir,
    emptyOutDir: true,
    target: "es2022",
    chunkSizeWarningLimit: 4000,
    rolldownOptions: {
      input: { index: `${root}/index.html` },
    },
  },
});
