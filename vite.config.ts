/// <reference types="vitest/config" />
import { defineConfig, type Plugin } from "vite";
import { configDefaults } from "vitest/config";
// @ts-expect-error type error without @types/node package
import process from "node:process";
// @ts-expect-error type error without @types/node package
import { cpSync, existsSync, readFileSync, statSync } from "node:fs";
// @ts-expect-error type error without @types/node package
import { join, resolve } from "node:path";
// @ts-expect-error type error without @types/node package
import { fileURLToPath } from "node:url";
// @ts-expect-error Node build script without type declarations.
import { resolveStudioFile, studioMime } from "./scripts/studio-files.mjs";
const host = process.env.TAURI_DEV_HOST;

/** The hwp editor (rhwp-studio), built by `npm run build:studio` (vite.studio.config.ts). */
const studioBuild = join(fileURLToPath(new URL(".", import.meta.url)), "build", "hwp-studio");

/**
 * Serves the built hwp editor at /hwp-studio/ in dev, and copies it to dist/hwp-studio after the
 * app build. `predev` and `build` build it first.
 */
function hwpStudio(): Plugin {
  let outDir = "";
  let building = false;
  return {
    name: "va-hwp-studio",
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
      building = config.command === "build";
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        if (!/^\/hwp-studio(?:[/?#]|$)/.test(url)) return next();
        const file = resolveStudioFile(studioBuild, url);
        if (file === null || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", studioMime(file));
        res.end(readFileSync(file));
      });
    },
    closeBundle() {
      // Vite also runs closeBundle when the dev server (and Vitest's) shuts down.
      if (!building) return;
      if (!existsSync(join(studioBuild, "index.html"))) {
        throw new Error(`${studioBuild} is missing; run \`npm run build:studio\` before the app build`);
      }
      cpSync(studioBuild, join(outDir, "hwp-studio"), { recursive: true });
    },
  };
}

// https://vite.dev/config/
export default defineConfig(() => ({
  plugins: [hwpStudio()],

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  // Mesh parsing runs in ES module workers.
  worker: {
    format: "es" as const,
  },
  // vendor/rhwp ships upstream tests we do not run.
  // Tests that import the vendored studio sources resolve its `@/` alias.
  test: {
    exclude: [...configDefaults.exclude, "vendor/**"],
    alias: [
      {
        find: /^@\//,
        replacement: `${join(fileURLToPath(new URL(".", import.meta.url)), "vendor", "rhwp", "rhwp-studio", "src").replace(/\\/g, "/")}/`,
      },
    ],
  },
  build: {
    target: "es2022",
    // dist/.vite/manifest.json feeds scripts/check-bundle.mjs.
    manifest: true,
  },
}));
