import { describe, expect, it } from "vitest";
import type { LocatedSuggestion } from "../src/shared/schema";
import { initialState, reducer, verifySuggestions, type AppState } from "../src/web/state";

const sg = (id: string, start: number, end: number, original: string, paragraphId = 0): LocatedSuggestion => ({
  id,
  paragraphId,
  start,
  end,
  original,
  replacement: "X",
  category: "typo",
  severity: "error",
  reason: "",
});

const result = (from: number, to: number, suggestions: LocatedSuggestion[]) => ({
  type: "event" as const,
  event: {
    type: "chunk_result" as const,
    chunkIndex: 0,
    fromParagraph: from,
    toParagraph: to,
    suggestions,
    unlocated: [],
    dropped: { markup: 0, protectedTerm: 0, duplicate: 0 },
  },
});

describe("verifySuggestions", () => {
  it("text.slice(start,end) が original と一致しない提案は client_mismatch に降格する", () => {
    const text = "あいうえお";
    const { valid, mismatched } = verifySuggestions(text, [sg("1", 1, 3, "いう"), sg("2", 1, 3, "かき"), sg("3", 4, 9, "お")]);
    expect(valid.map((s) => s.id)).toEqual(["1"]);
    expect(mismatched.map((s) => [s.id, s.why])).toEqual([
      ["2", "client_mismatch"],
      ["3", "client_mismatch"],
    ]);
  });
});

describe("reducer", () => {
  const started = (): AppState => reducer(initialState, { type: "start_review", text: "あいうえお\nかきくけこ" });

  it("chunk_result で検証済みの提案を追加し、再試行時は同じ段落範囲の結果を置き換える", () => {
    let s = started();
    s = reducer(s, result(0, 1, [sg("a", 0, 2, "あい", 0), sg("b", 6, 8, "かき", 1)]));
    expect(s.suggestions.map((x) => x.id)).toEqual(["a", "b"]);
    s = reducer(s, result(1, 1, [sg("c", 8, 10, "くけ", 1)]));
    expect(s.suggestions.map((x) => x.id)).toEqual(["a", "c"]);
  });

  it("重なる提案は相互排他: 採用すると相手は却下、一括採用では先の1件だけ採用", () => {
    let s = started();
    s = reducer(s, result(0, 0, [sg("a", 0, 3, "あいう"), sg("b", 2, 4, "うえ"), sg("c", 4, 5, "お")]));
    const single = reducer(s, { type: "decide", ids: ["b"], decision: "accepted" });
    expect(single.decisions).toMatchObject({ a: "rejected", b: "accepted" });
    const switched = reducer(single, { type: "decide", ids: ["a"], decision: "accepted" });
    expect(switched.decisions).toMatchObject({ a: "accepted", b: "rejected" });
    const bulk = reducer(s, { type: "decide", ids: ["a", "b", "c"], decision: "accepted" });
    expect(bulk.decisions).toMatchObject({ a: "accepted", b: "rejected", c: "accepted" });
  });

  it("ストリームが途中で切れたら未完了チャンクを再試行可能なエラーにする", () => {
    let s = started();
    s = reducer(s, {
      type: "event",
      event: {
        type: "meta",
        chunks: [
          { chunkIndex: 0, fromParagraph: 0, toParagraph: 0 },
          { chunkIndex: 1, fromParagraph: 1, toParagraph: 1 },
        ],
        paragraphCount: 2,
        settingsUpdatedAt: "",
        workId: null,
        workTitle: null,
        model: "m",
      },
    });
    s = reducer(s, result(0, 0, []));
    s = reducer(s, { type: "stream_end", error: "切断" });
    expect(s.running).toBe(false);
    expect(s.chunks.map((c) => c.status)).toEqual(["done", "error"]);
    expect(s.chunks[1]!.retryable).toBe(true);
  });
});
