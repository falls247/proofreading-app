import { describe, expect, it } from "vitest";
import { applyDecisions, buildClusters, buildConflictMap } from "../src/shared/apply";
import { analyzeMarkup, overlapsTokens } from "../src/shared/hameln";
import { chunkBlocks, splitBlocks } from "../src/shared/paragraphs";
import type { MarkupSettings } from "../src/shared/schema";

const markup: MarkupSettings = { knownTags: ["red", "text"], allowTagArgs: true, extraProtectedPatterns: [] };

/** 改行コード・全角空白・ルビ・傍点・特殊タグ・サロゲートペアを含むフィクスチャ */
const FIXTURE =
  "　|比企谷《ひきがや》八幡は《《ぼっち》》である。\r\n" +
  "「やっはろー」と《red》由比ヶ浜《/red》は言った。𠮷野家🍜\n" +
  "\n" +
  "　《text:s1.5》大きな文字《/text》\r" +
  "最終行に改行なし";

describe("applyDecisions", () => {
  it("採用なしなら入力と完全一致する", () => {
    const suggestions = [
      { id: "a", start: 3, end: 6, replacement: "X" },
      { id: "b", start: 30, end: 33, replacement: "" },
    ];
    expect(applyDecisions(FIXTURE, suggestions, new Set())).toBe(FIXTURE);
    expect(applyDecisions(FIXTURE, [], new Set(["a"]))).toBe(FIXTURE);
  });

  it("採用分のみ反映し、配列順に依存しない", () => {
    const text = "空は暗らく、そうゆうことだ";
    const s1 = { id: "1", start: 2, end: 5, replacement: "暗く" };
    const s2 = { id: "2", start: 6, end: 10, replacement: "そういう" };
    const s3 = { id: "3", start: 0, end: 1, replacement: "海" };
    expect(applyDecisions(text, [s1, s2, s3], new Set(["1", "2"]))).toBe("空は暗く、そういうことだ");
    expect(applyDecisions(text, [s2, s3, s1], new Set(["2", "1"]))).toBe("空は暗く、そういうことだ");
  });

  it("重なる提案の同時採用はエラー", () => {
    const s1 = { id: "1", start: 0, end: 3, replacement: "a" };
    const s2 = { id: "2", start: 2, end: 4, replacement: "b" };
    expect(() => applyDecisions("abcdef", [s1, s2], new Set(["1", "2"]))).toThrow();
  });

  it("重なりの対応表とクラスタ", () => {
    const list = [
      { id: "1", start: 0, end: 3 },
      { id: "2", start: 2, end: 4 },
      { id: "3", start: 5, end: 6 },
    ];
    expect(buildConflictMap(list).get("1")).toEqual(["2"]);
    expect(buildConflictMap(list).has("3")).toBe(false);
    expect(buildClusters(list).map((c) => c.ids)).toEqual([["1", "2"], ["3"]]);
  });
});

describe("splitBlocks / chunkBlocks", () => {
  it("ブロックの範囲を繋ぐと原文を再構成できる（区切りは改行のみ）", () => {
    const blocks = splitBlocks(FIXTURE, 3000);
    let rebuilt = "";
    let cursor = 0;
    for (const b of blocks) {
      const gap = FIXTURE.slice(cursor, b.start);
      expect(gap === "" || /^(\r\n|\n|\r)$/.test(gap)).toBe(true);
      rebuilt += gap + FIXTURE.slice(b.start, b.end);
      cursor = b.end;
    }
    expect(rebuilt).toBe(FIXTURE);
    expect(blocks).toHaveLength(5);
  });

  it("上限超の段落は文末記号の後ろで分割する", () => {
    const text = "あいうえお。かきくけこ。さしすせそ。";
    const blocks = splitBlocks(text, 8);
    expect(blocks.map((b) => text.slice(b.start, b.end))).toEqual(["あいうえお。", "かきくけこ。", "さしすせそ。"]);
  });

  it("文末記号がなければ上限で強制分割し、記号トークンとサロゲートペアの途中では切らない", () => {
    const text = "あいう|漢字《かんじ》えおかきくけこ";
    const { tokens } = analyzeMarkup(text, markup);
    const blocks = splitBlocks(text, 4, tokens);
    for (const b of blocks) {
      expect(tokens.some((t) => t.start < b.end && b.end < t.end)).toBe(false);
    }
    expect(blocks.map((b) => text.slice(b.start, b.end)).join("")).toBe(text);

    const emoji = "あいう𠮷えお";
    const eb = splitBlocks(emoji, 4);
    expect(eb.map((b) => emoji.slice(b.start, b.end))).toEqual(["あいう", "𠮷えお"]);
  });

  it("チャンクは上限字数以内でブロック境界に沿う", () => {
    const text = Array.from({ length: 10 }, (_, i) => `段落${i}。`.repeat(5)).join("\n");
    const blocks = splitBlocks(text, 3000);
    const chunks = chunkBlocks(blocks, 40);
    for (const c of chunks) {
      const size = blocks.slice(c.fromBlock, c.toBlock + 1).reduce((n, b) => n + b.end - b.start, 0);
      expect(size).toBeLessThanOrEqual(40);
    }
    expect(chunks[0]!.fromBlock).toBe(0);
    expect(chunks.at(-1)!.toBlock).toBe(blocks.length - 1);
    for (let i = 1; i < chunks.length; i++) expect(chunks[i]!.fromBlock).toBe(chunks[i - 1]!.toBlock + 1);
  });
});

describe("analyzeMarkup", () => {
  const codes = (text: string, s: MarkupSettings = markup) => analyzeMarkup(text, s).notices.map((n) => n.code);

  it("正しいルビ・傍点・タグは通知なし", () => {
    expect(codes(FIXTURE)).toEqual([]);
  });

  it("記号は保護トークンになり、文章部分はならない", () => {
    const text = "|比企谷《ひきがや》";
    const { tokens } = analyzeMarkup(text, markup);
    expect(tokens.map((t) => text.slice(t.start, t.end))).toEqual(["|", "《", "》"]);
    expect(overlapsTokens(tokens, 1, 4)).toBe(false); // 親文字
    expect(overlapsTokens(tokens, 5, 9)).toBe(false); // ルビ文字
    expect(overlapsTokens(tokens, 3, 5)).toBe(true); // 《 を含む
  });

  it("ルビの構文エラーを検出する", () => {
    expect(codes("|漢字のあと")).toEqual(["ruby_no_reading"]);
    expect(codes("|漢字《かんじ")).toEqual(["ruby_unclosed"]);
    expect(codes("|漢字《》")).toEqual(["ruby_empty"]);
    expect(codes(`|漢字《${"あ".repeat(21)}》`)).toEqual(["ruby_too_long"]);
    expect(codes(`|漢字《${"a".repeat(60)}》`)).toEqual([]);
    expect(codes("漢字《かんじ》")).toEqual(["ruby_missing_bar"]);
    expect(codes("｜漢字《かんじ》")).toEqual(["ruby_fullwidth_bar"]);
  });

  it("傍点・括弧の構文エラーを検出する", () => {
    expect(codes("《《傍点")).toEqual(["emph_unclosed"]);
    expect(codes("《ただの括弧")).toEqual(["bracket_unclosed"]);
    expect(codes("閉じだけ》")).toEqual(["bracket_stray"]);
    // 段落をまたぐ傍点は閉じ忘れ扱い
    expect(codes("《《傍点\n》》")).toContain("emph_unclosed");
  });

  it("タグの開閉不一致を検出する（段落をまたいだ対応は許可）", () => {
    expect(codes("《red》赤\n赤《/red》")).toEqual([]);
    expect(codes("《red》赤")).toEqual(["tag_unclosed"]);
    expect(codes("赤《/red》")).toEqual(["tag_close_without_open"]);
    expect(codes("《red》《text:s2》a《/red》《/text》")).toEqual(
      expect.arrayContaining(["tag_crossed", "tag_unclosed", "tag_close_without_open"]),
    );
  });

  it("未登録タグは info、閉じタグ不要のタグは対応付けしない", () => {
    const notices = analyzeMarkup("《blue》青《/blue》", markup).notices;
    expect(notices.map((n) => [n.code, n.level])).toEqual([["tag_unknown", "info"]]);
    expect(codes("《br》改行", { ...markup, knownTags: ["br/"] })).toEqual([]);
  });

  it("追加保護パターンは保護され、内部は記法として解析しない", () => {
    const s = { ...markup, extraProtectedPatterns: ["【挿絵表示】"] };
    const text = "本文【挿絵表示】本文";
    const { tokens, notices } = analyzeMarkup(text, s);
    expect(tokens.map((t) => text.slice(t.start, t.end))).toEqual(["【挿絵表示】"]);
    expect(notices).toEqual([]);
  });
});
