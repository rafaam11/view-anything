// The studio's content-loss report for an export (vendor export-content-loss.ts, schema 1). A report of
// any other shape is refused whole: a save must never go ahead on a report read in part.

export type LossCode = "binaryContentEmptied" | "controlOmitted" | "metadataReduced";
export interface ContentLossRecord {
  code: LossCode;
  subject: "binaryData" | "control" | "fieldParameters";
  path: string;
  reason: "resourceReadFailedOrLimitExceeded" | "storedCompressionMismatch" | "rawPassthroughUnavailable" | "unsupportedByOutputFormat";
  resourceId?: number;
}
export interface ContentLossReport { schemaVersion: 1; count: number; losses: ContentLossRecord[] }

const CODES: readonly string[] = ["binaryContentEmptied", "controlOmitted", "metadataReduced"] satisfies LossCode[];
const SUBJECTS: readonly string[] = ["binaryData", "control", "fieldParameters"] satisfies ContentLossRecord["subject"][];
const REASONS: readonly string[] = [
  "resourceReadFailedOrLimitExceeded", "storedCompressionMismatch", "rawPassthroughUnavailable", "unsupportedByOutputFormat",
] satisfies ContentLossRecord["reason"][];
/** The studio adds the format it exported to; it says nothing about the losses. */
const OUTPUT_FORMATS: readonly unknown[] = ["hwp", "hwpx"];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const has = (v: Record<string, unknown>, key: string) => Object.keys(v).includes(key);
/** `v` has every key of `required`, and no key outside `required` and `optional`. */
const keysAre = (v: Record<string, unknown>, required: string[], optional: string[] = []) =>
  required.every(k => has(v, k)) && Object.keys(v).every(k => required.includes(k) || optional.includes(k));

function parseRecord(v: unknown): ContentLossRecord | null {
  if (!isRecord(v) || !keysAre(v, ["code", "subject", "path", "reason"], ["resourceId"])) return null;
  const { code, subject, path, reason, resourceId } = v;
  if (typeof code !== "string" || !CODES.includes(code)) return null;
  if (typeof subject !== "string" || !SUBJECTS.includes(subject)) return null;
  if (typeof path !== "string" || typeof reason !== "string" || !REASONS.includes(reason)) return null;
  const record = { code, subject, path, reason } as ContentLossRecord;
  if (has(v, "resourceId")) {
    if (typeof resourceId !== "number" || !Number.isSafeInteger(resourceId) || resourceId < 0) return null;
    record.resourceId = resourceId;
  }
  return record;
}

/** The report in schema 1, or null when it is anything else. */
export function parseLossReport(v: unknown): ContentLossReport | null {
  if (!isRecord(v) || !keysAre(v, ["schemaVersion", "count", "losses"], ["outputFormat"])) return null;
  if (v.schemaVersion !== 1 || !Array.isArray(v.losses) || v.count !== v.losses.length) return null;
  if (has(v, "outputFormat") && !OUTPUT_FORMATS.includes(v.outputFormat)) return null;
  const losses: ContentLossRecord[] = [];
  for (const item of v.losses) {
    const record = parseRecord(item);
    if (!record) return null;
    losses.push(record);
  }
  return { schemaVersion: 1, count: losses.length, losses };
}

/** What was lost, leaving out where: the same loss elsewhere in the document is not a new one. */
export function lossKey(r: ContentLossRecord): string {
  return JSON.stringify([r.code, r.subject, r.reason, r.resourceId ?? null]);
}

/** The losses whose key is not in `accepted`; all of them when nothing was accepted yet. */
export function newLosses(r: ContentLossReport, accepted: Set<string> | null): ContentLossRecord[] {
  return accepted ? r.losses.filter(l => !accepted.has(lossKey(l))) : [...r.losses];
}

const LINES: Record<LossCode, (n: number) => string> = {
  binaryContentEmptied: n => `첨부 데이터 ${n}개의 내용을 비웁니다`,
  controlOmitted: n => `개체 ${n}개를 뺍니다`,
  metadataReduced: n => `필드 설정 ${n}개의 정보를 줄입니다`,
};

/** One line per kind of loss with its count, kinds in the order they first appear. */
export function lossLines(rs: ContentLossRecord[]): string[] {
  const counts = new Map<LossCode, number>();
  for (const r of rs) counts.set(r.code, (counts.get(r.code) ?? 0) + 1);
  return Array.from(counts, ([code, n]) => LINES[code](n));
}
