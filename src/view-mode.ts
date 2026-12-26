/** The same file can be shown by its own viewer or as text; the address decides which. */

export function isMarkdown(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

/** `line`: the source line the view starts at; the first line is where every view starts anyway. */
export function viewUrl(path: string, text: boolean, line?: number): string {
  const at = line !== undefined && Number.isInteger(line) && line > 1 ? `&line=${line}` : "";
  return "?file=" + encodeURIComponent(path) + (text ? "&text=1" : "") + at;
}

/** The source line the address asks for, or null to start at the top. */
export function startLine(search = location.search): number | null {
  const raw = new URLSearchParams(search).get("line") ?? "";
  return /^[1-9]\d{0,8}$/.test(raw) && raw !== "1" ? Number(raw) : null;
}

/**
 * Reopens the file in this window. A relative address drops any `#heading`; replacing it keeps
 * switching back and forth out of the history, so "back" still leaves the document.
 */
export function openAs(path: string, text: boolean, line?: number): void {
  location.replace(viewUrl(path, text, line));
}
