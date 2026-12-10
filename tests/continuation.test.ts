import { describe, expect, it } from "vitest";
import { draftOffset, insertContinuation, isInsertionBoundary, textareaOffset } from "../src/shared/continuation";

describe("続きの挿入位置", () => {
  it("CRLF付きの下書きとtextareaのオフセットを相互変換できる", () => {
    const draft = "前\r\n文\r\n\r\n後";
    const originalOffsets = [0, 1, 3, 4, 6, 8, 9];
    expect(originalOffsets.map((_, offset) => draftOffset(draft, offset))).toEqual(originalOffsets);
    expect(originalOffsets.map((offset) => textareaOffset(draft, offset))).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("前後の空白・記法・改行と候補の改行を保持する", () => {
    const before = "　|森《もり》を抜けた。\r\n";
    const after = "　扉は閉まった。\r\n";
    expect(insertContinuation(before + after, before.length, "　振り向いた。\n")).toBe(before + "　振り向いた。\n" + after);
    expect(insertContinuation(before, before.length, after)).toBe(before + after);
  });

  it("サロゲートペアとCRLFの内部を除外し、本文先頭と末尾を認める", () => {
    const draft = "前🌙\r\n後";
    expect([0, 1, 3, 5, 6].every((offset) => isInsertionBoundary(draft, offset))).toBe(true);
    expect([-1, 1.5, 2, 4, 7].some((offset) => isInsertionBoundary(draft, offset))).toBe(false);
  });
});
