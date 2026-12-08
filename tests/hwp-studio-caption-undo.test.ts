// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

// The command module imports many dialogs; none of them is used by insert:caption-toggle.
vi.mock("@/ui/picture-props-dialog", () => ({ PicturePropsDialog: class {} }));
vi.mock("@/ui/chart-data-dialog", () => ({ ChartDataDialog: class {} }));
vi.mock("@/ui/equation-editor-dialog", () => ({ EquationEditorDialog: class {} }));
vi.mock("@/ui/equation-props-dialog", () => ({ EquationPropertiesDialog: class {} }));
vi.mock("@/ui/symbols-dialog", () => ({ SymbolsDialog: class {} }));
vi.mock("@/ui/bookmark-dialog", () => ({ BookmarkDialog: class {} }));
vi.mock("@/ui/endnote-shape-dialog", () => ({ EndnoteShapeDialog: class {} }));
vi.mock("@/ui/field-insert-dialog", () => ({ FieldInsertDialog: class {} }));
vi.mock("@/ui/shape-picker", () => ({ showShapePicker: vi.fn() }));
vi.mock("@/ui/toast", () => ({ showToast: vi.fn() }));

import { insertCommands } from "../vendor/rhwp/rhwp-studio/src/command/commands/insert";

type Op = {
  kind: string;
  operationType?: string;
  operation: (wasm: unknown) => unknown;
  meta?: { refresh?: string };
};

const ref = { sec: 0, ppi: 3, ci: 0, type: "picture" };
const outside = { sectionIndex: 0, paragraphIndex: 2, charOffset: 5 };

let calls: string[];
let ops: Op[];
let drop: boolean;
let hasCaption: boolean;
let wasm: Record<string, ReturnType<typeof vi.fn>>;

function run(): void {
  const ih = {
    getSelectedPictureRef: () => ref,
    getPositionOutsideSelectedPicture: () => outside,
    getCursorPosition: () => ({ sectionIndex: 9, paragraphIndex: 9, charOffset: 9 }),
    executeOperation: (op: Op) => {
      ops.push(op);
      if (!drop) op.operation(wasm);
    },
    exitPictureObjectSelectionAndAfterEdit: () => calls.push("exit"),
    enterInlineEditing: (...args: unknown[]) => calls.push(`enter:${args.join(",")}`),
  };
  const services = { getInputHandler: () => ih, wasm, eventBus: { emit: (n: string) => calls.push(`emit:${n}`) } };
  const cmd = insertCommands.find((c) => c.id === "insert:caption-toggle");
  if (!cmd) throw new Error("command missing");
  cmd.execute(services as never);
}

beforeEach(() => {
  calls = [];
  ops = [];
  drop = false;
  hasCaption = false;
  wasm = {
    getPictureProperties: vi.fn(() => ({ hasCaption })),
    setPictureProperties: vi.fn(() => {
      calls.push("set");
      return { captionCharOffset: 6 };
    }),
    getCellParagraphLength: vi.fn(() => 12),
  };
});

describe("insert:caption-toggle history", () => {
  it("records adding a caption as a snapshot and sets props only inside it", () => {
    run();
    expect(ops).toHaveLength(1);
    expect(ops[0].kind).toBe("snapshot");
    expect(ops[0].meta?.refresh).toBe("none");
    expect(wasm.setPictureProperties).toHaveBeenCalledTimes(1);
    expect(calls).toEqual(["set", "exit", "enter:0,3,0,6"]);
  });

  it("does not enter caption editing when the router drops the operation", () => {
    drop = true;
    run();
    expect(ops).toHaveLength(1);
    expect(wasm.setPictureProperties).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("does not record when the picture already has a caption", () => {
    hasCaption = true;
    run();
    expect(ops).toHaveLength(0);
    expect(wasm.setPictureProperties).not.toHaveBeenCalled();
    expect(calls).toEqual(["exit", "enter:0,3,0,12"]);
  });
});
