import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));
const pkg = join(root, "node_modules/@rhwp/core");
const shipped = join(root, "public/licenses/rhwp");
const noble = join(root, "node_modules/@noble/hashes");
const studioShipped = join(root, "public/licenses/rhwp-studio");
const fontLicenses = join(root, "vendor/rhwp/rhwp-studio/public/fonts/licenses");
/** Shipped path (under public/licenses/rhwp-studio) -> the original it is copied from. */
const STUDIO_NOTICES: Record<string, string> = {
  LICENSE: join(root, "vendor/rhwp/LICENSE"),
  "fonts/Cafe24Ssurround-LICENSE.pdf": join(fontLicenses, "Cafe24Ssurround-LICENSE.pdf"),
  "fonts/Cafe24Supermagic-LICENSE.pdf": join(fontLicenses, "Cafe24Supermagic-LICENSE.pdf"),
  "fonts/HappinessSans-LICENSE.pdf": join(fontLicenses, "HappinessSans-LICENSE.pdf"),
  "noble-hashes/LICENSE": join(noble, "LICENSE"),
};

/** Every file under `dir`, as forward-slash paths relative to it, sorted. */
const files = (dir: string): string[] =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter(e => e.isFile())
    .map(e => relative(dir, join(e.parentPath, e.name)).replaceAll("\\", "/"))
    .sort();

test("the engine is pinned to the build its notices were copied from", () => {
  const app = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  expect(app.dependencies["@rhwp/core"]).toBe("file:vendor/rhwp-core/rhwp-core-0.9.1-va.1.tgz");
  expect(JSON.parse(readFileSync(join(pkg, "package.json"), "utf8")).version).toBe("0.9.1-va.1");
});

test("the app ships the engine's license and every notice, byte for byte", () => {
  const expected = ["LICENSE", ...files(join(pkg, "notices")).map(f => `notices/${f}`)].sort();
  expect(files(shipped)).toEqual(expected);
  for (const file of expected) {
    expect(readFileSync(join(shipped, file)).equals(readFileSync(join(pkg, file))), file).toBe(true);
  }
});

test("the studio's hash library is pinned to the version its license was copied from", () => {
  const app = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  expect(app.devDependencies["@noble/hashes"]).toBe("2.4.0");
  expect(JSON.parse(readFileSync(join(noble, "package.json"), "utf8")).version).toBe("2.4.0");
});

test("the app ships the studio's MIT license, its Cafe24 and Happiness Sans font licenses and @noble/hashes' license, byte for byte", () => {
  expect(files(studioShipped)).toEqual(Object.keys(STUDIO_NOTICES).sort());
  for (const [file, source] of Object.entries(STUDIO_NOTICES)) {
    expect(readFileSync(join(studioShipped, file)).equals(readFileSync(source)), file).toBe(true);
  }
});
