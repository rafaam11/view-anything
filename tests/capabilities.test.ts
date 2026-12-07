import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { EXECUTABLE_EXTENSIONS } from "../src/md/links";

const cap = JSON.parse(readFileSync(new URL("../src-tauri/capabilities/default.json", import.meta.url), "utf8"));

/** `exe` -> `**\/*.[eE][xX][eE]` (the opener scope glob is case-sensitive). */
function denyGlob(ext: string): string {
  return "**/*." + [...ext].map((c) => (/[a-z]/i.test(c) ? `[${c.toLowerCase()}${c.toUpperCase()}]` : c)).join("");
}

test("opener open-path denies every executable extension the link classifier blocks", () => {
  const entry = cap.permissions.find((p: unknown) => typeof p === "object" && (p as { identifier: string }).identifier === "opener:allow-open-path");
  expect(entry).toBeDefined();
  // `**` does not reach Linux's ~/.local/share, where the hwp backups are: they are named apart.
  expect(entry.allow).toEqual([{ path: "**" }, { path: "$APPDATA/hwp-backups" }, { path: "$APPDATA/hwp-backups/**" }]);
  const denied = new Set((entry.deny ?? []).map((d: { path: string }) => d.path));
  for (const ext of EXECUTABLE_EXTENSIONS) expect(denied.has(denyGlob(ext)), ext).toBe(true);
});

test("the dialog plugin only opens the native file pickers; windows may be restored", () => {
  const names = cap.permissions.filter((p: unknown) => typeof p === "string");
  expect(names).toContain("dialog:allow-open");
  expect(names).toContain("dialog:allow-save");
  expect(names).toContain("core:window:allow-unminimize");
  expect(names.filter((n: string) => n.startsWith("dialog:"))).toEqual(["dialog:allow-open", "dialog:allow-save"]);
});
