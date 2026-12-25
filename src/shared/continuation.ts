import { z } from "zod";

export const CONTINUATION_LIMITS = {
  minChars: 10,
  maxChars: 3000,
  defaultChars: 100,
  instructionChars: 500,
  candidates: 3,
} as const;

const requestFields = {
  text: z.string().refine((text) => text.trim().length > 0),
  workId: z.string().nullable(),
  targetChars: z.number().int().min(CONTINUATION_LIMITS.minChars).max(CONTINUATION_LIMITS.maxChars),
  instruction: z.string().max(CONTINUATION_LIMITS.instructionChars).trim().default(""),
};

export const ContinuationRequestSchema = z.discriminatedUnion("mode", [
  z.object({ ...requestFields, mode: z.literal("end") }),
  z.object({ ...requestFields, mode: z.literal("cursor"), cursor: z.number().int().min(0) }),
]);
export type ContinuationRequest = z.infer<typeof ContinuationRequestSchema>;
export type ContinuationMode = ContinuationRequest["mode"];

export const ContinuationResultSchema = z.object({
  candidates: z.array(z.string().min(1).refine((text) => text.trim().length > 0))
    .length(CONTINUATION_LIMITS.candidates)
    .refine((candidates) => new Set(candidates.map((text) => text.trim())).size === candidates.length),
});
export type ContinuationEvent =
  | { type: "result"; candidates: string[] }
  | { type: "error"; message: string };

/** textarea は CRLF を LF に正規化するため、選択位置を元の本文の位置に戻す。 */
export function draftOffset(draft: string, textareaOffset: number): number {
  let offset = textareaOffset;
  for (const match of draft.matchAll(/\r\n/g)) {
    if (match.index >= offset) break;
    offset++;
  }
  return offset;
}

export function isInsertionBoundary(text: string, offset: number): boolean {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) return false;
  const left = text.charCodeAt(offset - 1);
  const right = text.charCodeAt(offset);
  return !(left === 13 && right === 10) &&
    !(left >= 0xd800 && left <= 0xdbff && right >= 0xdc00 && right <= 0xdfff);
}

/** 字下げの全角空白や開き括弧で始まる案は、新しい行から始まる文とみなす。 */
const LINE_START = /^[\u3000「『（(【〈《〔［“]/;

/**
 * 採用する案を本文に合わせる。改行コードは本文に CRLF があれば CRLF、なければ LF に揃える。
 * 挿入位置が行末（後ろが本文の終わりか改行）で、その行に文字があり、案が新しい行から始まる文なら、案の前に改行を補う。
 * 地の文で始まる案は、台詞の直後の「と言った。」のように同じ行へ続く場合があるため改行を補わない。
 * 行の途中への挿入では行を分けない。
 */
export function prepareContinuation(text: string, offset: number, candidate: string): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const normalized = candidate.replace(/\r\n|\r|\n/g, eol);
  const before = text.slice(0, offset);
  const atLineEnd = offset === text.length || /[\r\n]/.test(text[offset]!);
  if (!atLineEnd || /[\r\n]/.test(normalized[0] ?? "") || !LINE_START.test(normalized)) return normalized;
  const lastLine = before.slice(Math.max(before.lastIndexOf("\n"), before.lastIndexOf("\r")) + 1);
  return lastLine.trim() ? eol + normalized : normalized;
}

export function insertContinuation(text: string, offset: number, candidate: string): string {
  return text.slice(0, offset) + candidate + text.slice(offset);
}

export function textareaOffset(text: string, draftPosition: number): number {
  return text.slice(0, draftPosition).replace(/\r\n/g, "\n").length;
}
export function wrapRuby(draft: string, start: number, end: number) {
  const from = draftOffset(draft, start);
  const to = draftOffset(draft, end);
  const text = draft.slice(0, from) + "|" + draft.slice(from, to) + "《》" + draft.slice(to);
  return { text, position: textareaOffset(text, to + 2) };
}
