import { button, el, input, row, paintRange } from "./ui";
import { declarations, parameters, replacement } from "./parameters";

export class ParameterPanel {
  root = el("div", "sc-details");
  private defaults = new Map<string, number>();
  constructor(
    private editor: HTMLTextAreaElement,
    private change: (name: string) => void,
    private edit: () => void,
  ) {
    this.root.hidden = true;
    this.reset();
  }
  reset() {
    this.defaults.clear();
    this.paint();
  }
  paint() {
    const { root, editor } = this;
    const list = parameters(editor.value);
    root.replaceChildren();
    if (editor.readOnly) root.append(button("코드 편집 열기", this.edit));
    {
      if (!list.length) root.append(el("p", "", "노출할 숫자 변수의 바로 위에 # @param 주석을 추가하세요."));
      const name = input("text", "노출할 변수 이름");
      name.placeholder = "변수 이름";
      const note = el("p");
      const expose = button("추가", () => {
        if (list.some((p) => p.name === name.value.trim())) {
          note.textContent = "이미 등록된 변수입니다.";
          return;
        }
        const indices = declarations(editor.value, name.value.trim());
        const pos = indices[0];
        if (
          editor.readOnly ||
          indices.length !== 1 ||
          !replacement(editor.value.slice(0, pos) + "# @param\n" + editor.value.slice(pos), name.value.trim(), 0)
        ) {
          note.textContent = "한 번만 선언한 숫자 변수를 입력하세요.";
          return;
        }
        editor.setRangeText("# @param\n", pos, pos, "preserve");
        this.change(name.value);
        this.paint();
      });
      expose.disabled = editor.readOnly;
      const extra = el("details");
      extra.open = !list.length;
      extra.append(el("summary", "", "변수 추가"), row("변수", name, expose), note);
      root.append(extra);
    }
    for (const p of list) {
      const m = p.meta,
        label = m.label || p.name;
      root.append(el("h3", "", label));
      if (m.description) root.append(el("p", "", m.description));
      if (p.reason) {
        root.append(el("p", "", p.reason));
        continue;
      }
      if (!this.defaults.has(p.name)) this.defaults.set(p.name, p.value);
      const set = (value: number) => {
        const r = replacement(editor.value, p.name, value);
        if (editor.readOnly || !r) {
          this.paint();
          return;
        }
        editor.setRangeText(r.text, r.start, r.end, "preserve");
        this.change(p.name);
      };
      const reset = button(
        "↺",
        () => {
          set(Number(m.default ?? this.defaults.get(p.name)));
          this.paint();
        },
        "기본값 복원",
      );
      const wrap = el("fieldset", "sc-param");
      wrap.disabled = editor.readOnly;
      if (m.type === "bool") {
        const c = input("checkbox", label);
        c.checked = p.value === 1;
        c.onchange = () => set(Number(c.checked));
        wrap.append(c, reset);
      } else if (m.type === "select") {
        const select = el("select");
        select.setAttribute("aria-label", label);
        for (const [text, value] of p.options) select.add(new Option(text, String(value), false, value === p.value));
        select.onchange = () => set(Number(select.value));
        wrap.append(select, reset);
      } else {
        const value = input("number", label);
        value.step = "any";
        value.value = String(p.value);
        const range = input("range", label + " 슬라이더");
        range.min = m.min;
        range.max = m.max;
        range.step = m.step ?? "any";
        range.value = value.value;
        paintRange(range);
        value.oninput = () => {
          if (value.value !== "" && value.validity.valid) {
            set(value.valueAsNumber);
            range.value = value.value;
            paintRange(range);
          }
        };
        value.onblur = () => {
          if (!value.value) this.paint();
        };
        range.oninput = () => {
          paintRange(range);
          value.value = range.value;
          set(range.valueAsNumber);
        };
        wrap.append(value, el("span", "", m.unit), reset);
        if (m.min != null && m.max != null) {
          const scale = el("div", "sc-scale");
          scale.append(el("small", "", m.min), el("small", "", m.max));
          wrap.append(range, scale);
        }
      }
      root.append(wrap);
    }
  }
}
