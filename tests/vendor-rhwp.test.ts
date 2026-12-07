// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
// @ts-expect-error Node build script tested directly.
import { escapingImports, isKept } from "../scripts/vendor-rhwp-studio.mjs";

test("isKept keeps studio sources and drops tests, samples, wasm, upstream configs and the AI assistant", () => {
  expect(isKept("rhwp-studio/src/main.ts")).toBe(true);
  expect(isKept("rhwp-shared/pdf/import-worker.js")).toBe(true);
  expect(isKept("assets/fonts/enclosed-pua-metrics.json")).toBe(true);
  for (const p of [
    "rhwp-studio/e2e/a.ts",
    "rhwp-studio/tests/a.ts",
    "rhwp-studio/public/samples/a.hwp",
    "rhwp-studio/public/rhwp_bg.wasm",
    "rhwp-studio/vite.config.ts",
    "rhwp-studio/package.json",
    "rhwp-studio/src/ai/plugin.ts",
    "rhwp-studio/src/ai/ui/ai-panel.css",
  ]) {
    expect(isKept(p), p).toBe(false);
  }
});

test("escapingImports lists relative imports that leave the vendored tree", () => {
  expect(escapingImports({ "rhwp-studio/src/a.ts": "import x from '../../../outside/x';" })).toEqual([
    "rhwp-studio/src/a.ts -> ../../../outside/x",
  ]);
  expect(escapingImports({ "rhwp-shared/pdf/import-worker.js": "import init from '../../pkg/rhwp.js';" })).toEqual([]);
});

test("vendored tree records its upstream commit and patches", () => {
  expect(readFileSync("vendor/rhwp/UPSTREAM", "utf8")).toMatch(/^981ce66b[0-9a-f]{32}\s*$/);
  expect(readFileSync("vendor/rhwp/PATCH.md", "utf8")).toMatch(/01-same-origin-parent[\s\S]*02-wasm-url[\s\S]*03-install-va[\s\S]*04-links-no-navigate[\s\S]*05-embed-print/);
});
