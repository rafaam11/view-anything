// Names of the backups edit mode takes before its first save over a document. Rust (hwp_backup.rs)
// keeps them in app_data_dir/hwp-backups/<key>/ and checks both parts again.
import { sha256Hex } from "./hash";

/**
 * The folder of a document's backups: 16 hex digits of its path's hash, so same-named files keep
 * apart. Pass the real path (`platform.canonicalPath`) so one file has one folder.
 */
export async function backupKey(path: string): Promise<string> {
  return (await sha256Hex(path)).slice(0, 16);
}

// Rust takes names up to 255 bytes and adds `-1`..`-99` after the time when a backup of the same
// second exists; 252 leaves room for those 3 bytes.
const MAX_NAME_BYTES = 252;
const utf8 = new TextEncoder();
const two = (n: number) => String(n).padStart(2, "0");

/**
 * `<stem>.<yyyyMMdd-HHmmss>.<ext>` in local time, ext in lowercase. Characters a backup name may not
 * hold (path separators, `:`, control characters) become `_`, and a long stem is cut to fit 252 bytes.
 */
export function backupName(name: string, now: Date): string {
  const dot = name.lastIndexOf(".");
  const ext = (dot < 0 ? "hwp" : name.slice(dot + 1)).toLowerCase();
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is replaced
  let stem = (dot < 0 ? name : name.slice(0, dot)).replace(/[/\\:\u0000-\u001f\u007f-\u009f]/g, "_") || "_";
  const time = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
  const tail = `.${time}.${ext}`;
  const room = MAX_NAME_BYTES - utf8.encode(tail).length;
  if (utf8.encode(stem).length > room) {
    const chars = Array.from(stem);
    while (chars.length > 1 && utf8.encode(chars.join("")).length > room) chars.pop();
    stem = chars.join("");
  }
  return stem + tail;
}
