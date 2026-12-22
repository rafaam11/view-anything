// @vitest-environment node
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
// @ts-expect-error Node build script tested directly.
import { packageManifest, patchNames, VERSION } from "../scripts/build-rhwp-core.mjs";

const TGZ = `vendor/rhwp-core/rhwp-core-${VERSION}.tgz`;

test("the app depends on the vendored engine build", () => {
  const app = JSON.parse(readFileSync("package.json", "utf8"));
  expect(app.dependencies["@rhwp/core"]).toBe(`file:${TGZ}`);
  expect(JSON.parse(readFileSync("node_modules/@rhwp/core/package.json", "utf8"))).toEqual(packageManifest(VERSION));
});

test("PATCH.md records the tgz digest and every engine patch", () => {
  const notes = readFileSync("vendor/rhwp-core/PATCH.md", "utf8");
  const sha256 = createHash("sha256").update(readFileSync(TGZ)).digest("hex");
  expect(notes).toContain(sha256);
  const patches: string[] = patchNames();
  expect(patches).toEqual(readdirSync("vendor/rhwp-core/patches").filter(n => n.endsWith(".patch")).sort());
  expect(patches.length).toBeGreaterThan(0);
  for (const patch of patches) expect(notes, patch).toContain(patch.replace(/\.patch$/, ""));
});

test("the engine patches apply to the same upstream commit as the studio", () => {
  expect(readFileSync("vendor/rhwp-core/UPSTREAM", "utf8")).toBe(readFileSync("vendor/rhwp/UPSTREAM", "utf8"));
});
