import { describe, expect, it } from "vitest";
import { parseContinuationPrefs } from "../src/web/continuationPrefs";
import { draftOffset, insertContinuation, isInsertionBoundary, prepareContinuation, textareaOffset, wrapRuby } from "../src/shared/continuation";

it("選択範囲をルビ記法で囲み、読みの入力位置を返す", () => {
  expect(wrapRuby("前\r\n漢字後", 2, 4)).toEqual({ text: "前\r\n|漢字《》後", position: 6 });
});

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

  it("行末への挿入で新しい行から始まる案だけ、前に改行を補う", () => {
    const end = (text: string, candidate: string) => prepareContinuation(text, text.length, candidate);
    expect(end("扉を開けた。", "「待って」")).toBe("\n「待って」");
    expect(end("扉を開けた。\r\n後", "　振り向いた。")).toBe("\r\n　振り向いた。");
    expect(end("「待って」", "と彼女は言った。")).toBe("と彼女は言った。");
    expect(end("扉を開けた。\n", "「待って」")).toBe("「待って」");
    expect(end("扉を開けた。\n　", "「待って」")).toBe("「待って」");
    expect(end("扉を開けた。", "\n「待って」")).toBe("\n「待って」");
    // 本文途中の行末には補い、行の途中や行頭には補わない
    const text = "扉を開けた。\r\n　俺は座った。";
    expect(prepareContinuation(text, "扉を開けた。".length, "「待って」")).toBe("\r\n「待って」");
    expect(prepareContinuation(text, "扉を".length, "「待って」")).toBe("「待って」");
    expect(prepareContinuation(text, "扉を開けた。\r\n".length, "「待って」")).toBe("「待って」");
  });

  it("案の改行コードを本文に合わせる", () => {
    expect(prepareContinuation("前\r\n後", 1, "一\n二\r\n三\n")).toBe("一\r\n二\r\n三\r\n");
    expect(prepareContinuation("前\n後", 1, "一\r\n二\r三\n")).toBe("一\n二\n三\n");
  });
});

describe("続きの提案の操作設定", () => {
  it("保存値がなければ初期値（カーソル位置・100字）を使い、保存した値を復元する", () => {
    expect(parseContinuationPrefs(null)).toEqual({ mode: "cursor", targetChars: 100 });
    expect(parseContinuationPrefs('{"mode":"end","targetChars":3000}')).toEqual({ mode: "end", targetChars: 3000 });
    expect(parseContinuationPrefs('{"mode":"end","targetChars":10}')).toEqual({ mode: "end", targetChars: 10 });
  });

  it("壊れた保存値や範囲外の項目は初期値に戻す", () => {
    expect(parseContinuationPrefs("{")).toEqual({ mode: "cursor", targetChars: 100 });
    expect(parseContinuationPrefs('{"mode":"side","targetChars":500}')).toEqual({ mode: "cursor", targetChars: 500 });
    expect(parseContinuationPrefs('{"mode":"end","targetChars":100.5}')).toEqual({ mode: "end", targetChars: 100 });
    expect(parseContinuationPrefs('{"mode":"end","targetChars":9}')).toEqual({ mode: "end", targetChars: 100 });
  });
});
