/** The same file can be shown by its own viewer or as text; the address decides which. */

export function isMarkdown(path: string): boolean {
  return /\.(md|markdown)$/i.test(path);
}

export function viewUrl(path: string, text: boolean): string {
  return "?file=" + encodeURIComponent(path) + (text ? "&text=1" : "");
}

/** Reopens the file in this window. A relative address drops any `#heading`, so the view starts at the top. */
export function openAs(path: string, text: boolean): void {
  location.assign(viewUrl(path, text));
}
