// Messages between the HWP viewer and its engine worker. Pure types, no worker or DOM globals.

export type HwpFormat = "hwp" | "hwpx";

/** A page's size in CSS px (96 dpi), as the engine's SVG root states it. */
export interface PageSize {
  width: number;
  height: number;
}

/**
 * One run of text on a page, for the selectable text layer: the SVG draws every glyph on its
 * own and leaves spaces out, so selection and copy use these runs instead.
 */
export interface TextRun {
  text: string;
  /** Top-left corner and width of the run in page px; `size` is the font size in px. */
  x: number;
  y: number;
  w: number;
  size: number;
  /**
   * Where each character starts, from the run's left edge, and where the last one ends: one more
   * than the run has Unicode scalars, or `[0, w]` when the engine gave no usable boundaries.
   */
  charX: number[];
  /** The run's font family as the document names it, empty when unknown. */
  font: string;
  /** What goes before this run when copied: nothing within a paragraph, a tab between cells on one line, else a line break. */
  sep: "" | "\t" | "\n";
}

/** Why the worker could not do what it was asked; the viewer turns the code into the message. */
export type FailureCode = "engine" | "password" | "drm" | "corrupt" | "unsupported" | "read" | "render";

/** `text` asks for the whole document's text, as copying every page would give it. */
export type ToWorker =
  | { type: "open"; bytes: ArrayBuffer }
  | { type: "render"; page: number }
  | { type: "text" };

/** `text-failed` is the answer to `text` only: the engine still runs, unlike after `failed` without a page. */
export type FromWorker =
  | { type: "opened"; format: HwpFormat; pages: PageSize[] }
  | { type: "page"; page: number; svg: string; text: TextRun[] }
  | { type: "text"; text: string }
  | { type: "text-failed"; detail: string }
  | { type: "failed"; code: FailureCode; detail: string; page?: number };
