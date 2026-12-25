import { describe, expect, it } from "vitest";
import { ChunkResultSchema } from "../src/shared/schema";
import { ContinuationResultSchema } from "../src/shared/continuation";
import { parseStructuredOutput } from "../src/server/structuredOutput";

describe("構造化出力の検証", () => {
  it("校正結果の JSON を検証する", () => {
    expect(parseStructuredOutput('{"suggestions":[]}', ChunkResultSchema)).toEqual({ suggestions: [] });
    expect(() => parseStructuredOutput('{"suggestions":42}', ChunkResultSchema)).toThrow("出力形式");
  });
  it("不正な JSON と続きの候補のスキーマ違反を拒否する", () => {
    expect(() => parseStructuredOutput('{', ContinuationResultSchema)).toThrow("JSON");
    expect(() => parseStructuredOutput('{"candidates":42}', ContinuationResultSchema)).toThrow("出力形式");
  });
});
