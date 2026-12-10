import { z } from "zod";

export const CONTINUATION_LIMITS = {
  minChars: 100,
  maxChars: 3000,
  defaultChars: 500,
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

export function insertContinuation(text: string, offset: number, candidate: string): string {
  return text.slice(0, offset) + candidate + text.slice(offset);
}

export function textareaOffset(text: string, draftPosition: number): number {
  return text.slice(0, draftPosition).replace(/\r\n/g, "\n").length;
}
