import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Options, SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { describe, expect, it } from "vitest";
import type { ContinuationEvent } from "../src/shared/continuation";
import { analyzeMarkup } from "../src/shared/hameln";
import { chunkBlocks, splitBlocks } from "../src/shared/paragraphs";
import type { LocatedSuggestion, ProofreadEvent, Provider, Settings, SuggestionRaw } from "../src/shared/schema";
import { protectedTerms, singleCharTerms } from "../src/shared/terms";
import { buildChildEnv, findNonSubscriptionAuthVars } from "../src/server/childEnv";
import type { AppConfig } from "../src/server/config";
import { oregairuSeed } from "../src/server/defaults/oregairu";
import { filterSuggestions } from "../src/server/filters";
import { locateSuggestions } from "../src/server/locate";
import { buildUserPrompt, composeSystemPrompt, FIXED_RULES } from "../src/server/prompt";
import { checkSession, ChunkError, proofreadChunk, type QueryFn } from "../src/server/proofreader";
import { createApp } from "../src/server/routes";
import { defaultSettings, SettingsStore } from "../src/server/settingsStore";

let idSeq = 0;
const newId = () => `s${idSeq++}`;

const raw = (r: Partial<SuggestionRaw> & Pick<SuggestionRaw, "paragraphId" | "original" | "replacement">): SuggestionRaw => ({
  contextBefore: "",
  category: "typo",
  severity: "error",
  reason: "テスト",
  ...r,
});

function locate(text: string, raws: SuggestionRaw[]) {
  const blocks = splitBlocks(text, 3000);
  const chunk = chunkBlocks(blocks, 3000)[0]!;
  return locateSuggestions(text, blocks, chunk, raws, newId);
}

describe("locateSuggestions", () => {
  it("段落内で一意なら位置を確定する", () => {
    const text = "一行目。\n空は暗らく、雨が降りそうだった。";
    const { located } = locate(text, [raw({ paragraphId: 1, original: "暗らく", replacement: "暗く" })]);
    expect(located).toHaveLength(1);
    expect(text.slice(located[0]!.start, located[0]!.end)).toBe("暗らく");
  });

  it("複数一致は contextBefore で絞り込み、絞れなければ ambiguous", () => {
    const text = "そうゆう話と、そうゆう話。";
    const ok = locate(text, [raw({ paragraphId: 0, original: "そうゆう", replacement: "そういう", contextBefore: "話と、" })]);
    expect(ok.located[0]!.start).toBe(7);
    const ng = locate(text, [raw({ paragraphId: 0, original: "そうゆう", replacement: "そういう" })]);
    expect(ng.unlocated[0]!.why).toBe("ambiguous");
  });

  it("見つからなければ not_found、段落ID違いでもチャンク内で一意なら救済する", () => {
    const text = "一行目。\n二行目の誤記。";
    const r = locate(text, [
      raw({ paragraphId: 0, original: "存在しない", replacement: "x" }),
      raw({ paragraphId: 0, original: "誤記", replacement: "誤字" }),
    ]);
    expect(r.unlocated.map((u) => u.why)).toEqual(["not_found"]);
    expect(r.located[0]!.paragraphId).toBe(1);
  });

  it("範囲外の段落IDは invalid_paragraph、重複と無変更は除外、character は suggestion に固定", () => {
    const text = "あいうえお";
    const r = locate(text, [
      raw({ paragraphId: 9, original: "かきく", replacement: "x" }),
      raw({ paragraphId: 0, original: "いう", replacement: "イウ" }),
      raw({ paragraphId: 0, original: "いう", replacement: "イウ" }),
      raw({ paragraphId: 0, original: "え", replacement: "え" }),
      raw({ paragraphId: 0, original: "お", replacement: "オ", category: "character", severity: "error" }),
    ]);
    expect(r.unlocated.map((u) => u.why)).toEqual(["invalid_paragraph"]);
    expect(r.located).toHaveLength(2);
    expect(r.duplicates).toBe(1);
    expect(r.located[1]!.severity).toBe("suggestion");
  });
});

describe("filterSuggestions", () => {
  const work = oregairuSeed();
  const terms = protectedTerms(work);
  const markup = defaultSettings().markup;

  function run(text: string, start: number, end: number, replacement: string) {
    const s: LocatedSuggestion = {
      id: "x",
      paragraphId: 0,
      start,
      end,
      original: text.slice(start, end),
      replacement,
      category: "typo",
      severity: "error",
      reason: "",
    };
    return filterSuggestions(text, [s], analyzeMarkup(text, markup).tokens, terms);
  }

  it("記号トークンに重なる提案・記号を挿入する提案は破棄、ルビ文字内の誤字提案は残す", () => {
    const text = "|比企谷《ひきがや》が来た";
    expect(run(text, 3, 5, "").droppedMarkup).toBe(1); // 「谷《」
    expect(run(text, 9, 11, "《が》").droppedMarkup).toBe(1);
    expect(run(text, 5, 9, "ひきがや").kept).toHaveLength(1); // ルビ内（無変更だが範囲チェックのみ）
  });

  it("保護語を書き換える提案は破棄、保護語を残す修正と登録語の誤記修正は残す", () => {
    expect(run("ゆきのんわ言った", 0, 5, "雪乃は").droppedProtected).toBe(1);
    expect(run("ゆきのんわ言った", 0, 5, "ゆきのんは").kept).toHaveLength(1);
    expect(run("由比ケ浜さん", 0, 4, "由比ヶ浜").kept).toHaveLength(1);
    // 保護語の一部だけを変える提案も破棄
    expect(run("由比ヶ浜さん", 2, 3, "ケ").droppedProtected).toBe(1);
  });

  it("1文字の語は保護語に含めず、警告対象として返す", () => {
    const w = { ...work, glossary: "南\n奉仕部" };
    expect(protectedTerms(w)).not.toContain("南");
    expect(singleCharTerms(w)).toEqual(["南"]);
    expect(protectedTerms(null)).toEqual([]);
  });
});

describe("prompt", () => {
  it("固定ルールは常に末尾に付き、編集した方針が反映される", () => {
    const sp = composeSystemPrompt("独自の方針です。");
    expect(sp.startsWith("独自の方針です。")).toBe(true);
    expect(sp.endsWith(FIXED_RULES)).toBe(true);
  });

  it("作品プロファイルを注入し、作品なしなら注入しない。空行は送らない", () => {
    const text = "本文一行目\n\n本文三行目";
    const blocks = splitBlocks(text, 3000);
    const withWork = buildUserPrompt(text, blocks, oregairuSeed());
    expect(withWork).toContain("<work_profile>");
    expect(withWork).toContain("由比ヶ浜結衣");
    expect(withWork).toContain("奉仕部");
    expect(withWork).toContain('<p id="0">本文一行目</p>');
    expect(withWork).not.toContain('<p id="1">');
    expect(buildUserPrompt(text, blocks, null)).not.toContain("<work_profile>");
  });
});

describe("SettingsStore", () => {
  const tmp = () => join(mkdtempSync(join(tmpdir(), "proofread-test-")), "settings.json");

  it("未作成なら俺ガイルのシードを書き出し、保存→再読込で一致する", async () => {
    const path = tmp();
    const store = new SettingsStore(path);
    const first = await store.load();
    expect(first.activeWorkId).toBe("oregairu");
    expect(first.works[0]!.characters.length).toBeGreaterThan(20);
    expect(JSON.parse(readFileSync(path, "utf8")).activeWorkId).toBe("oregairu");

    const edited: Settings = { ...first, proofreadingPrompt: "変更後の方針" };
    const saved = await store.save(edited);
    expect(saved.ok).toBe(true);
    expect((await store.load()).proofreadingPrompt).toBe("変更後の方針");
  });

  it("不正な値は拒否する（空の方針、存在しない作品、不正な正規表現、ID重複）", async () => {
    const store = new SettingsStore(tmp());
    const base = await store.load();
    expect((await store.save({ ...base, proofreadingPrompt: "  " })).ok).toBe(false);
    expect((await store.save({ ...base, activeWorkId: "nope" })).ok).toBe(false);
    expect((await store.save({ ...base, markup: { ...base.markup, extraProtectedPatterns: ["("] } })).ok).toBe(false);
    expect((await store.save({ ...base, works: [base.works[0], base.works[0]] })).ok).toBe(false);
  });

  it("破損したJSONは既定値にフォールバックする（ファイルは上書きしない）", async () => {
    const path = tmp();
    writeFileSync(path, "{ broken");
    const settings = await new SettingsStore(path).load();
    expect(settings.activeWorkId).toBe("oregairu");
    expect(readFileSync(path, "utf8")).toBe("{ broken");
  });
});

describe("childEnv", () => {
  it("サブスク以外の認証変数と親セッションの変数を除去する", () => {
    const env = buildChildEnv({
      PATH: "/bin",
      HOME: "/home/u",
      ANTHROPIC_API_KEY: "k",
      ANTHROPIC_AUTH_TOKEN: "t",
      CLAUDE_CODE_USE_BEDROCK: "1",
      CLAUDECODE: "1",
      CLAUDE_CODE_ENTRYPOINT: "cli",
      CLAUDE_EFFORT: "max",
      CLAUDE_CODE_OAUTH_TOKEN: "oauth",
    });
    expect(env.PATH).toBe("/bin");
    expect(env.CLAUDE_CODE_OAUTH_TOKEN).toBe("oauth");
    for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "CLAUDE_CODE_USE_BEDROCK", "CLAUDECODE", "CLAUDE_CODE_ENTRYPOINT", "CLAUDE_EFFORT"]) {
      expect(env[k]).toBeUndefined();
    }
    expect(env.ENABLE_CLAUDEAI_MCP_SERVERS).toBe("false");
    expect(env.CLAUDE_CODE_DISABLE_AUTO_MEMORY).toBe("1");
    expect(findNonSubscriptionAuthVars({ ANTHROPIC_API_KEY: "k", ANTHROPIC_PROFILE: "" })).toEqual(["ANTHROPIC_API_KEY"]);
  });
});

// ---- モックの query ----

type InitOverrides = Partial<{ apiKeySource: string; tools: string[]; mcp_servers: { name: string; status: string }[]; plugins: { name: string; path: string }[] }>;

function initMsg(o: InitOverrides = {}): SDKMessage {
  return {
    type: "system",
    subtype: "init",
    apiKeySource: "none",
    tools: ["StructuredOutput"],
    mcp_servers: [],
    plugins: [{ name: "cc-plugin-sec-default", path: "builtin" }],
    model: "claude-opus-5-5",
    ...o,
  } as unknown as SDKMessage;
}

function resultMsg(o: Record<string, unknown>): SDKMessage {
  return { type: "result", subtype: "success", is_error: false, stop_reason: "tool_use", result: "", errors: [], ...o } as unknown as SDKMessage;
}

function mockQuery(handler: (prompt: string, options: Options | undefined, call: number) => SDKMessage[]): QueryFn & { calls: { prompt: string; options?: Options }[] } {
  const calls: { prompt: string; options?: Options }[] = [];
  const fn = ((params: { prompt: string; options?: Options }) => {
    calls.push(params);
    const messages = handler(params.prompt, params.options, calls.length);
    return (async function* () {
      for (const m of messages) yield m;
    })();
  }) as unknown as QueryFn & { calls: typeof calls };
  fn.calls = calls;
  return fn;
}

const chunkParams = (queryFn: QueryFn) => ({
  userPrompt: "u",
  systemPrompt: "s",
  model: "m",
  effort: "medium" as const,
  cwd: "/tmp",
  signal: new AbortController().signal,
  queryFn,
});

describe("proofreadChunk", () => {
  it("success の structured_output を返し、分離オプションを渡す", async () => {
    const q = mockQuery(() => [initMsg(), resultMsg({ structured_output: { suggestions: [] } })]);
    await expect(proofreadChunk(chunkParams(q))).resolves.toEqual({ suggestions: [] });
    const opts = q.calls[0]!.options!;
    expect(opts.settingSources).toEqual([]);
    expect(opts.tools).toEqual([]);
    expect(opts.strictMcpConfig).toBe(true);
    expect(opts.persistSession).toBe(false);
    expect(opts.env?.ANTHROPIC_API_KEY).toBeUndefined();
  });

  it("各種失敗を ChunkError に変換する", async () => {
    const cases: [SDKMessage[], boolean][] = [
      [[initMsg(), resultMsg({ subtype: "error_max_structured_output_retries", errors: [] })], true],
      [[initMsg(), resultMsg({ is_error: true, result: "API Error: 500" })], true],
      [[initMsg(), resultMsg({ is_error: true, result: "Not logged in · Please run /login" })], false],
      [[initMsg(), resultMsg({ stop_reason: "refusal", is_error: true })], false],
      [[initMsg(), resultMsg({ structured_output: { suggestions: [{ bad: 1 }] } })], true],
      [[initMsg()], true],
    ];
    for (const [messages, retryable] of cases) {
      const err = await proofreadChunk(chunkParams(mockQuery(() => messages))).catch((e) => e);
      expect(err).toBeInstanceOf(ChunkError);
      expect((err as ChunkError).retryable).toBe(retryable);
    }
  });

  it("認証ゲート: サブスク以外の認証・想定外ツール・MCP・ユーザープラグインで中断する", async () => {
    expect(checkSession(initMsg() as never)).toBeNull();
    for (const o of [
      { apiKeySource: "ANTHROPIC_API_KEY" },
      { apiKeySource: "/login managed key" },
      { tools: ["StructuredOutput", "Bash"] },
      { mcp_servers: [{ name: "x", status: "connected" }] },
      { plugins: [{ name: "user-plugin", path: "/home/u/.claude/plugins/x" }] },
    ]) {
      expect(checkSession(initMsg(o) as never)).not.toBeNull();
      const err = await proofreadChunk(chunkParams(mockQuery(() => [initMsg(o), resultMsg({ structured_output: { suggestions: [] } })]))).catch((e) => e);
      expect((err as ChunkError).retryable).toBe(false);
    }
  });
});

// ---- API 結合テスト ----

async function readEvents<T = ProofreadEvent>(res: Response): Promise<T[]> {
  const body = await res.text();
  return body
    .split("\n\n")
    .map((frame) => frame.split("\n").find((l) => l.startsWith("data:")))
    .filter((l): l is string => !!l)
    .map((l) => JSON.parse(l.slice(5).trim()) as T);
}

function makeApp(queryFn: QueryFn, overrides: Partial<AppConfig> = {}, provider?: Provider) {
  const dir = mkdtempSync(join(tmpdir(), "proofread-app-"));
  const config: AppConfig = {
    model: "claude-opus-5-5",
    effort: "medium",
    chunkChars: 3000,
    concurrency: 2,
    maxChars: 30000,
    port: 0,
    settingsPath: join(dir, "settings.json"),
    ...overrides,
  };
  const store = new SettingsStore(config.settingsPath);
  return { app: createApp({ config, store, cwd: dir, provider, queryFn, retryDelayMs: 0, log: () => {} }), store };
}

const post = (app: ReturnType<typeof makeApp>["app"], body: unknown) =>
  app.request("/api/proofread", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("POST /api/proofread", () => {
  const TEXT = "|比企谷《ひきがや》は空が暗らく見えた。\n「やっはろー」とゆきのんわ言った。";

  it("提案を位置確定・フィルタしてSSEで返す", async () => {
    const q = mockQuery(() => [
      initMsg(),
      resultMsg({
        structured_output: {
          suggestions: [
            raw({ paragraphId: 0, original: "暗らく", replacement: "暗く" }),
            raw({ paragraphId: 1, original: "ゆきのんわ", replacement: "ゆきのんは", category: "grammar" }),
            raw({ paragraphId: 1, original: "やっはろー", replacement: "こんにちは", category: "style", severity: "suggestion" }),
            raw({ paragraphId: 0, original: "《ひきがや》", replacement: "" }),
            raw({ paragraphId: 1, original: "存在しない", replacement: "x" }),
          ],
        },
      }),
    ]);
    const { app } = makeApp(q);
    const events = await readEvents(await post(app, { text: TEXT, workId: "oregairu" }));
    expect(events[0]).toMatchObject({ type: "meta", model: "claude-opus-5-5", effort: "medium", provider: "anthropic" });
    expect(events.at(-1)).toEqual({ type: "done", ok: true });
    const result = events.find((e) => e.type === "chunk_result");
    if (result?.type !== "chunk_result") throw new Error("no result");
    expect(result.suggestions.map((s) => s.replacement)).toEqual(["暗く", "ゆきのんは"]);
    for (const s of result.suggestions) expect(TEXT.slice(s.start, s.end)).toBe(s.original);
    expect(result.unlocated.map((u) => u.why)).toEqual(["not_found"]);
    expect(result.dropped).toEqual({ markup: 1, protectedTerm: 1, duplicate: 0 });
    // 作品プロファイルが注入されている
    expect(q.calls[0]!.prompt).toContain("<work_profile>");
  });

  it("再試行可能な失敗は1回自動再試行し、それでも失敗なら chunk_error", async () => {
    const q = mockQuery(() => [initMsg(), resultMsg({ subtype: "error_max_structured_output_retries", errors: [] })]);
    const { app } = makeApp(q);
    const events = await readEvents(await post(app, { text: "本文", workId: null }));
    expect(q.calls).toHaveLength(2);
    expect(events.find((e) => e.type === "chunk_error")).toMatchObject({ retryable: true });
    expect(events.at(-1)).toEqual({ type: "done", ok: false });
  });

  it("range 指定の再実行で段落IDとオフセットが全文実行時と一致する", async () => {
    const text = ["一段落目の文章。", "二段落目の誤記。", "三段落目の文章。"].join("\n");
    const q = mockQuery(() => [initMsg(), resultMsg({ structured_output: { suggestions: [raw({ paragraphId: 1, original: "誤記", replacement: "誤字" })] } })]);
    const { app } = makeApp(q, { chunkChars: 9 });
    const full = await readEvents(await post(app, { text, workId: null }));
    const retry = await readEvents(await post(app, { text, workId: null, range: { fromParagraph: 1, toParagraph: 1 } }));
    const pick = (evs: ProofreadEvent[]) =>
      evs.flatMap((e) => (e.type === "chunk_result" ? e.suggestions.map((s) => [s.paragraphId, s.start, s.end]) : []));
    expect(pick(retry)).toEqual(pick(full).filter(([p]) => p === 1));
    expect(pick(retry)).toEqual([[1, 14, 16]]);
  });

  it("設定変更が次のリクエストから反映される", async () => {
    const q = mockQuery(() => [initMsg(), resultMsg({ structured_output: { suggestions: [] } })]);
    const { app, store } = makeApp(q);
    await readEvents(await post(app, { text: "本文", workId: null }));
    const s = await store.load();
    await store.save({ ...s, proofreadingPrompt: "新しい方針" });
    await readEvents(await post(app, { text: "本文", workId: null }));
    expect(String(q.calls[0]!.options!.systemPrompt)).not.toContain("新しい方針");
    expect(String(q.calls[1]!.options!.systemPrompt).startsWith("新しい方針")).toBe(true);
  });

  it("不正なリクエストは400（存在しない作品、上限超過、範囲外）", async () => {
    const { app } = makeApp(mockQuery(() => []), { maxChars: 5 });
    expect((await post(app, { text: "本文", workId: "nope" })).status).toBe(400);
    expect((await post(app, { text: "あいうえおか", workId: null })).status).toBe(400);
    expect((await post(app, { text: "本文", workId: null, range: { fromParagraph: 0, toParagraph: 5 } })).status).toBe(400);
  });
});

describe("POST /api/continuation", () => {
  const candidates = ["\n月を見上げた。", "\n呼び声がした。", "\n目を閉じた。"];
  const body = { text: "森を抜けた。\r\n扉は閉まった。", workId: "oregairu", targetChars: 500 };
  const request = (app: ReturnType<typeof makeApp>["app"], body: unknown) =>
    app.request("/api/continuation", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  it("カーソル前後・文量・追加指示・作品設定を渡し、比較用の3案を返す", async () => {
    const q = mockQuery(() => [initMsg(), resultMsg({ structured_output: { candidates } })]);
    const { app } = makeApp(q);
    const res = await request(app, { ...body, mode: "cursor", cursor: "森を抜けた。\r\n".length, instruction: "会話中心" });
    expect(await readEvents<ContinuationEvent>(res)).toEqual([{ type: "result", candidates }]);
    expect(q.calls).toHaveLength(1);
    expect(JSON.parse(q.calls[0]!.prompt)).toMatchObject({
      モード: "カーソル位置",
      一案あたりの目安文字数: 500,
      今回の展開の指示: "会話中心",
      作品プロフィール: expect.stringContaining("比企谷"),
      挿入位置の前の本文: "森を抜けた。\r\n",
      挿入位置の後の本文: "扉は閉まった。",
    });
    expect(q.calls[0]!.options).toMatchObject({ tools: [], settingSources: [], strictMcpConfig: true, persistSession: false });
  });

  it("末尾モードは本文全体を手前に置き、作品と追加指示は省略できる", async () => {
    const q = mockQuery(() => [initMsg(), resultMsg({ structured_output: { candidates } })]);
    const { app } = makeApp(q);
    const res = await request(app, { ...body, mode: "end", workId: null, targetChars: 3000 });
    expect(await readEvents<ContinuationEvent>(res)).toEqual([{ type: "result", candidates }]);
    expect(JSON.parse(q.calls[0]!.prompt)).toMatchObject({
      モード: "末尾",
      一案あたりの目安文字数: 3000,
      今回の展開の指示: "",
      作品プロフィール: null,
      挿入位置の前の本文: body.text,
      挿入位置の後の本文: "",
    });
  });

  it("本文・文量・カーソル位置・作品・指示が不正ならモデルを呼ばない", async () => {
    const q = mockQuery(() => []);
    const { app } = makeApp(q, { maxChars: body.text.length });
    const valid = { ...body, mode: "cursor", cursor: 0, targetChars: 100 };
    for (const invalid of [
      { text: "　\n" }, { text: "あ".repeat(body.text.length + 1) }, { cursor: body.text.length + 1 },
      { text: "🌙", cursor: 1 }, { text: "前\r\n後", cursor: 2 }, { cursor: -1 },
      { targetChars: 9 }, { targetChars: 3001 }, { targetChars: 100.5 }, { instruction: "あ".repeat(501) },
      { workId: "unknown" },
    ]) {
      expect((await request(app, { ...valid, ...invalid })).status).toBe(400);
    }
    expect(q.calls).toHaveLength(0);
  });

  it("認証条件を満たさない場合や、候補が重複した場合にエラーを返す", async () => {
    const q = mockQuery((_prompt, _options, call) => call === 1
      ? [initMsg({ apiKeySource: "ANTHROPIC_API_KEY" }), resultMsg({ structured_output: { candidates } })]
      : [initMsg(), resultMsg({ structured_output: { candidates: ["同じ", "同じ", "違う"] } })]);
    const { app } = makeApp(q);
    const run = async () => readEvents<ContinuationEvent>(await request(app, { ...body, mode: "end" }));
    expect(await run()).toEqual([{ type: "error", message: expect.stringContaining("認証") }]);
    expect(await run()).toEqual([{ type: "error", message: expect.stringContaining("出力形式") }]);
  });

  it("クライアントが応答を閉じるとモデルの実行を中止する", async () => {
    const modelStopped = new AbortController();
    const stopped = new Promise<void>((resolve) => modelStopped.signal.addEventListener("abort", () => resolve(), { once: true }));
    const { app } = makeApp(async function* ({ options }) {
      const signal = options!.abortController!.signal;
      yield initMsg();
      if (!signal.aborted) await new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
      modelStopped.abort();
    });
    const res = await request(app, { ...body, mode: "end" });
    await res.body!.cancel();
    await stopped;
  });
});

describe("GET /api/config", () => {
  it("現在の provider・model・effort のみを読み取り専用で返す", async () => {
    const { app } = makeApp(mockQuery(() => []));
    const res = await app.request("/api/config");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-5",
      effort: "medium",
    });

    const openai = makeApp(mockQuery(() => []), { model: "gpt-6.2-sol", effort: "high" }, "openai").app;
    const res2 = await openai.request("/api/config");
    expect(res2.status).toBe(200);
    expect(await res2.json()).toEqual({
      provider: "openai",
      model: "gpt-6.2-sol",
      effort: "high",
    });
  });
});

describe("GET/PUT /api/settings", () => {
  it("既定値・固定ルールを返し、PUTで検証付き保存する", async () => {
    const { app } = makeApp(mockQuery(() => []));
    const res = await app.request("/api/settings");
    const body = (await res.json()) as { settings: Settings; defaults: Settings; fixedRules: string };
    expect(body.fixedRules).toBe(FIXED_RULES);
    expect(body.defaults.works[0]!.id).toBe("oregairu");
    const put = (s: unknown) => app.request("/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(s) });
    expect((await put({ ...body.settings, proofreadingPrompt: "" })).status).toBe(400);
    const ok = await put({ ...body.settings, activeWorkId: null });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { settings: Settings }).settings.activeWorkId).toBeNull();
  });
});

describe("filterSuggestions の救済と例外", () => {
  const work = oregairuSeed();
  const terms = protectedTerms(work);
  const markup = defaultSettings().markup;
  const make = (text: string, original: string, replacement: string, category: LocatedSuggestion["category"] = "typo"): LocatedSuggestion => {
    const start = text.indexOf(original);
    return { id: "x", paragraphId: 0, start, end: start + original.length, original, replacement, category, severity: "error", reason: "" };
  };
  const run = (text: string, s: LocatedSuggestion) => filterSuggestions(text, [s], analyzeMarkup(text, markup).tokens, terms);

  it("ルビ直後の誤字で「》」を含めた提案は共通部分を削って残す", () => {
    const text = "|八幡《はちまん》わ言った";
    const r = run(text, make(text, "》わ", "》は"));
    expect(r.droppedMarkup).toBe(0);
    expect(r.kept[0]).toMatchObject({ original: "わ", replacement: "は" });
    expect(text.slice(r.kept[0]!.start, r.kept[0]!.end)).toBe("わ");
  });

  it("記号直後への挿入は、記号でない側の1文字を文脈に残す", () => {
    const text = "|八幡《はちまん》言った";
    const r = run(text, make(text, "》言", "》は言"));
    expect(r.kept[0]).toMatchObject({ original: "言", replacement: "は言" });
  });

  it("記号そのものを変える提案は救済せず破棄する", () => {
    const text = "|八幡《はちまん》が";
    expect(run(text, make(text, "《はちまん》", "（はちまん）")).droppedMarkup).toBe(1);
  });

  it("記号にかからない提案は文脈を削らない", () => {
    const text = "空は暗らく見えた";
    expect(run(text, make(text, "暗らく", "暗く")).kept[0]).toMatchObject({ original: "暗らく", replacement: "暗く" });
  });

  it("character カテゴリは登録された呼称への置き換えを保護語フィルタから除外する", () => {
    const text = "「比企谷くん、やっはろー」と結衣は言った。";
    const r = run(text, make(text, "比企谷くん", "ヒッキー", "character"));
    expect(r.kept).toHaveLength(1);
    expect(run(text, make(text, "比企谷くん", "ヒッキー", "style")).droppedProtected).toBe(1);
  });
});

describe("checkAccount", () => {
  it("Anthropic直結のサブスクなら問題なし、APIキー・他の接続先はエラー、契約種別なしは警告", async () => {
    const { checkAccount } = await import("../src/server/account");
    expect(checkAccount({ subscriptionType: "Claude Max", apiProvider: "firstParty" })).toEqual({ error: null, warning: null });
    expect(checkAccount({ subscriptionType: "Claude Max", apiProvider: "bedrock" }).error).not.toBeNull();
    expect(checkAccount({ subscriptionType: "Claude Max", apiKeySource: "ANTHROPIC_API_KEY" }).error).not.toBeNull();
    const noSub = checkAccount({ apiProvider: "firstParty" });
    expect(noSub.error).toBeNull();
    expect(noSub.warning).not.toBeNull();
  });
});

describe("locateSuggestions の引用不一致の救済", () => {
  it("ルビを省いた引用（実モデルで発生: 八幡》わ）を変更部分と手がかりで特定する", () => {
    const text = "　|八幡《はちまん》わ嫌な予感がした。前回のクッキーは、木炭のような何かだったからだ。";
    const r = locate(text, [raw({ paragraphId: 0, original: "八幡》わ", replacement: "八幡》は" })]);
    expect(r.unlocated).toEqual([]);
    expect(r.located[0]).toMatchObject({ original: "わ", replacement: "は" });
    expect(text.slice(r.located[0]!.start, r.located[0]!.end)).toBe("わ");
    // 救済後もフィルタを通過する
    const tokens = analyzeMarkup(text, defaultSettings().markup).tokens;
    expect(filterSuggestions(text, r.located, tokens, []).kept).toHaveLength(1);
  });

  it("ルビの記号ごと省いた引用（実モデルで発生: 八幡わ）も記法を除いた本文で特定する", () => {
    const text = "　|八幡《はちまん》わ嫌な予感がした。";
    const r = locate(text, [raw({ paragraphId: 0, original: "八幡わ", replacement: "八幡は" })]);
    expect(r.unlocated).toEqual([]);
    expect(text.slice(r.located[0]!.start, r.located[0]!.end)).toBe("わ");
    expect(r.located[0]!.replacement).toBe("は");
  });

  it("傍点・タグを省いた引用も特定する", () => {
    const text = "《《ぼっち》》でわある。《red》赤い文字《/red》が見えた";
    const r = locate(text, [
      raw({ paragraphId: 0, original: "ぼっちでわ", replacement: "ぼっちでは" }),
      raw({ paragraphId: 0, original: "文字が見えた", replacement: "文字が見えた。" }),
    ]);
    expect(r.unlocated).toEqual([]);
    expect(r.located.map((s) => [text.slice(s.start, s.end), s.replacement])).toEqual([
      ["わ", "は"],
      ["た", "た。"],
    ]);
  });

  it("手がかりで一意に決まらなければ not_found のまま", () => {
    const text = "あわい、あわい";
    const r = locate(text, [raw({ paragraphId: 0, original: "Xあわ", replacement: "Xあは" })]);
    expect(r.unlocated.map((u) => u.why)).toEqual(["not_found"]);
  });
});
