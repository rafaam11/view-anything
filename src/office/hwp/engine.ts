// The HWP engine: @rhwp/core (Rust compiled to wasm). The only file that imports it, loaded only
// by the engine worker, so no other viewer fetches the 27 MB wasm. Free of worker globals so node
// tests run the real engine on the fixtures.
import init, { HwpDocument } from "@rhwp/core";
import type { FailureCode, HwpFormat, PageSize, TextRun } from "./protocol";
import { documentText } from "./text-layer";

/** A failure with the code the viewer words; `message` is the engine's own text. */
export class EngineFailure extends Error {
  constructor(readonly code: FailureCode, detail: string) {
    super(detail);
  }
}

/** The engine throws plain strings; Error objects come from the wasm runtime itself. */
export function detailOf(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * The engine has no error codes, only Korean messages, so failures are told apart by what the
 * messages say. tests/hwp-engine.test.ts pins these against the real engine.
 */
const RULES: [FailureCode, string[]][] = [
  ["drm", ["DRM"]],
  ["password", ["비밀번호", "암호 문서", "암호화", "암호 오류", "복호화"]],
  ["unsupported", ["지원하지 않는 HWP"]],
  ["corrupt", ["EMPTY_FILE", "UNSUPPORTED_FILE_FORMAT", "잘못된 파일 시그니처", "너무 작습니다", "CFB 오류", "헤더 오류"]],
];

export function classifyError(e: unknown): FailureCode {
  const text = detailOf(e);
  return RULES.find(([, keys]) => keys.some(k => text.includes(k)))?.[0] ?? "read";
}

export function failureOf(e: unknown): { code: FailureCode; detail: string } {
  return e instanceof EngineFailure ? { code: e.code, detail: e.message } : { code: classifyError(e), detail: detailOf(e) };
}

/** Instantiates the wasm: Vite's asset URL in the worker, the bytes in node tests. */
export async function startEngine(wasm: string | BufferSource): Promise<void> {
  try {
    await init({ module_or_path: wasm });
  } catch (e) {
    throw new EngineFailure("engine", detailOf(e));
  }
}

export interface HwpPages {
  format: HwpFormat;
  pages: PageSize[];
  render(page: number): { svg: string; text: TextRun[] };
  /** Every page's text, joined as copying them all would; throws rather than leave a page out. */
  text(): string;
  close(): void;
}

/** Links come out as `<a href>` only in the print profile; its page size is `printSize`. */
const PROFILE = "print";

export function openDocument(bytes: Uint8Array): HwpPages {
  let doc: HwpDocument;
  try {
    doc = new HwpDocument(bytes);
  } catch (e) {
    throw new EngineFailure(classifyError(e), detailOf(e));
  }
  try {
    const count = doc.pageCount();
    if (!count) throw new EngineFailure("read", "페이지가 없습니다.");
    const pages = Array.from({ length: count }, (_, i) => pageSize(doc.getPageInfo(i)));
    const pageRuns = (page: number) => textRuns(JSON.parse(doc.getPageTextLayout(page)).runs ?? []);
    return {
      format: doc.getSourceFormat() === "hwpx" ? "hwpx" : "hwp",
      pages,
      render(page) {
        const svg = doc.renderPageSvgWithProfile(page, PROFILE);
        let text: TextRun[] = [];
        // Without the text layer the page still shows; it just cannot be selected.
        try { text = pageRuns(page); } catch { /* no selectable text */ }
        return { svg, text };
      },
      text: () => documentText(pages.map((_, i) => pageRuns(i))),
      close: () => doc.free(),
    };
  } catch (e) {
    doc.free();
    throw e instanceof EngineFailure ? e : new EngineFailure(classifyError(e), detailOf(e));
  }
}

/** px at 96 dpi. The print profile's SVG root has `printSize`, whole points rather than HWPUNIT. */
export function pageSize(json: string): PageSize {
  const info = JSON.parse(json) as { width?: number; height?: number; printSize?: { width?: number; height?: number } };
  const { width, height } = info.printSize ?? info;
  if (!(Number(width) > 0 && Number(height) > 0)) throw new Error(`잘못된 쪽 크기: ${json.slice(0, 200)}`);
  return { width: Number(width), height: Number(height) };
}

/** A run as getPageTextLayout gives it; cell runs also carry their cell path. */
export interface LayoutRun {
  text?: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Character boundaries from the run's left edge, one more than `text` has Unicode scalars. */
  charX?: unknown;
  fontFamily?: unknown;
  fontSize?: number;
  secIdx?: number;
  paraIdx?: number;
  parentParaIdx?: number;
  cellPath?: unknown[];
}

const paragraphOf = (r: LayoutRun) => `${r.secIdx}:${r.parentParaIdx ?? r.paraIdx}:${JSON.stringify(r.cellPath ?? null)}`;

/**
 * Runs with text, each with the separator copy puts before it: runs of one paragraph join as
 * they are (their text keeps its spaces, and wrapped lines are one paragraph), cells side by side
 * on one line are tab-separated, and anything else starts a new line.
 */
export function textRuns(runs: LayoutRun[]): TextRun[] {
  const out: TextRun[] = [];
  let prev: LayoutRun | null = null;
  for (const r of runs) {
    if (typeof r.text !== "string" || !r.text || ![r.x, r.y, r.w, r.h].every(Number.isFinite)) continue;
    let sep: TextRun["sep"] = "\n";
    if (!prev || paragraphOf(prev) === paragraphOf(r)) sep = "";
    else if (prev.cellPath && r.cellPath && Math.abs(prev.y - r.y) < Math.min(prev.h, r.h) / 2) sep = "\t";
    out.push({
      text: r.text, x: r.x, y: r.y, w: r.w, size: r.fontSize ?? r.h,
      charX: boundaries(r.charX, [...r.text].length) ?? [0, r.w],
      font: typeof r.fontFamily === "string" ? r.fontFamily : "",
      sep,
    });
    prev = r;
  }
  return out;
}

/**
 * The model boundaries, never `displayCharX`: those index the text as drawn, which a selection
 * cannot use. Null unless there is one per character plus the end, all finite.
 */
function boundaries(charX: unknown, chars: number): number[] | null {
  if (!Array.isArray(charX) || charX.length !== chars + 1) return null;
  return charX.every(Number.isFinite) ? charX as number[] : null;
}
