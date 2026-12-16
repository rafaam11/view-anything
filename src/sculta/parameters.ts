export interface Parameter {
  name: string;
  start: number;
  end: number;
  value: number;
  meta: Record<string, string>;
  options: [string, number][];
  reason?: string;
}

const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
function number(s: string) {
  return numeric.test(s) && Number.isFinite(Number(s));
}

export function parameters(code: string): Parameter[] {
  const seen = new Map<string, number>();
  const result: Parameter[] = [];
  for (const m of code.matchAll(/^[ \t]*([a-zA-Z_]\w*)[ \t]*=(?!=)/gm)) seen.set(m[1], (seen.get(m[1]) ?? 0) + 1);
  const pattern = /^#[ \t]*@param\b([^\r\n]*)\r?\n([A-Za-z_]\w*)[ \t]*=(?!=)[ \t]*([^#\r\n]*)/gm;
  for (const m of code.matchAll(pattern)) {
    const [, attrs, name, rhs] = m;
    const meta: Record<string, string> = Object.create(null);
    let reason: string | undefined;
    const unused = attrs.replace(/(?:^|\s+)(\w+)=(?:"((?:\\.|[^"\\])*)"|([^\s"]+))/g, (_, k, q, v) => {
      if (k in meta) reason = "중복된 속성";
      meta[k] = q == null ? v : q.replace(/\\(["\\])/g, "$1");
      return "";
    });
    const literal = rhs.trimEnd();
    const start = m.index! + m[0].length - rhs.length;
    const options: [string, number][] = [];
    if (
      unused.trim() ||
      !["number", "slider", "bool", "select"].includes(meta.type ?? "number") ||
      ["default", "min", "max", "step"].some((k) => k in meta && !number(meta[k])) ||
      Number(meta.min) >= Number(meta.max) ||
      Number(meta.step) <= 0
    )
      reason = "메타데이터 확인 필요";
    if (meta.type === "select") {
      for (const option of (meta.options ?? "").split(",")) {
        const [label, v, ...extra] = option.split(":").map((s) => s.trim());
        if (extra.length || !label || !number(v)) reason = "선택 목록 확인 필요";
        else options.push([label, Number(v)]);
      }
      if (!options.some(([, v]) => v === Number(literal))) reason = "목록에 없는 값";
    }
    if (meta.type === "bool" && !["0", "1"].includes(literal)) reason = "0 또는 1만 지원";
    if (!number(literal)) reason = "계산식은 코드에서 수정하세요";
    if (seen.get(name) !== 1) reason = "같은 이름의 선언이 여러 개입니다";
    result.push({ name, start, end: start + literal.length, value: Number(literal), meta, options, reason });
  }
  return result;
}

export function replacement(code: string, name: string, value: number) {
  const p = parameters(code).find((item) => item.name === name);
  if (!p || p.reason || !Number.isFinite(value)) return;
  if (p.meta.type === "bool" && value !== 0 && value !== 1) return;
  if (p.meta.type === "select" && !p.options.some(([, v]) => v === value)) return;
  return { start: p.start, end: p.end, text: String(value) };
}

export function declarations(code: string, name: string) {
  if (!/^[a-zA-Z_]\w*$/.test(name)) return [];
  return Array.from(code.matchAll(new RegExp("^" + name + "[ \\t]*=(?!=)", "gm")), (m) => m.index!);
}
