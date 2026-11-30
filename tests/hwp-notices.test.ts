import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = join(root, "node_modules/@rhwp/core");
const shipped = join(root, "public/licenses/rhwp");

/** Every file under `dir`, as forward-slash paths relative to it, sorted. */
const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile())
    .map(e => relative(dir, join(e.parentPath, e.name)).replaceAll("\\", "/"))
    .sort();

test("the engine is pinned to the version its notices were copied from", () => {
  const app = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  expect(app.dependencies["@rhwp/core"]).toBe("0.9.1");
  expect(JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).version).toBe("0.9.1");
});

test("the app ships the engine's license and every notice, byte for byte", () => {
  const expected = ["LICENSE", ...files(join(pkg, "notices")).map(f => `notices/${f}`)].sort();
  expect(files(shipped)).toEqual(expected);
  for (const file of expected) {
    expect(readFileSync(join(shipped, file)).equals(readFileSync(join(pkg, file))), file).toBe(true);
  }
});
