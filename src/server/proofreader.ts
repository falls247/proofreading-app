import { query as sdkQuery, type EffortLevel, type Options, type SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { ChunkResultSchema, type ChunkResult } from "../shared/schema";
import { buildChildEnv } from "./childEnv";
import { validateStructuredOutput } from "./structuredOutput";
import { runCodexQuery } from "./codex";
import type { Provider } from "./providerConfig";

export type QueryFn = (params: { prompt: string; options?: Options }) => AsyncIterable<SDKMessage>;

/** チャンク処理の失敗。retryable なら自動で1回再試行する */
export class ChunkError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "ChunkError";
  }
}

const PROOFREAD_OUTPUT_SCHEMA = z.toJSONSchema(ChunkResultSchema, { target: "draft-7" });

/** 許可するツール（outputFormat が追加する StructuredOutput のみ） */
const ALLOWED_TOOLS = new Set(["StructuredOutput"]);

type InitMessage = Extract<SDKMessage, { type: "system"; subtype: "init" }>;
type ResultMessage = Extract<SDKMessage, { type: "result" }>;

/**
 * セッション単位の認証・分離ゲート。
 * apiKeySource が "none" 以外（APIキー、apiKeyHelper、/login で作成したAPIキー）なら従量課金になるため中断する。
 * 子プロセスの環境からはBearerトークン・クラウドプロバイダ設定を除去済みなので、"none" はサブスク認証を意味する。
 */
export function checkSession(init: InitMessage): string | null {
  if (init.apiKeySource !== "none") {
    return `サブスクリプション以外の認証（${init.apiKeySource}）が使われようとしたため中断しました`;
  }
  const extraTools = init.tools.filter((t) => !ALLOWED_TOOLS.has(t));
  if (extraTools.length) return `想定外のツールが有効になっているため中断しました: ${extraTools.join(", ")}`;
  if (init.mcp_servers.length) {
    return `MCPサーバーが読み込まれているため中断しました: ${init.mcp_servers.map((m) => m.name).join(", ")}`;
  }
  const userPlugins = init.plugins.filter((p) => p.path !== "builtin");
  if (userPlugins.length) {
    return `ユーザーのプラグインが読み込まれているため中断しました: ${userPlugins.map((p) => p.name).join(", ")}`;
  }
  return null;
}

const AUTH_HINT = /not logged in|login|log in|authenticat|oauth|401|unauthori|credential|expired/i;

function interpretResult<T>(msg: ResultMessage, schema: z.ZodType<T>, resultName: string): T {
  if (msg.stop_reason === "refusal") {
    throw new ChunkError("モデルがこの部分の処理を拒否しました（内容による安全判定の可能性）", false);
  }
  if (msg.subtype === "success") {
    if (!msg.is_error && msg.structured_output !== undefined && msg.structured_output !== null) {
      try { return validateStructuredOutput(msg.structured_output, schema); }
      catch (error) { throw new ChunkError((error as Error).message, true); }
    }
    const detail = msg.result?.slice(0, 300) ?? "";
    if (AUTH_HINT.test(detail)) {
      throw new ChunkError(
        `認証エラーの可能性があります。ターミナルで \`claude auth login\` を実行してください（詳細: ${detail}）`,
        false,
      );
    }
    if (msg.api_error_status === 429) throw new ChunkError("レート制限に達しました。時間をおいて再試行してください", true);
    throw new ChunkError(`${resultName}を取得できませんでした${detail ? `: ${detail}` : ""}`, true);
  }
  if (msg.subtype === "error_max_structured_output_retries") {
    throw new ChunkError("モデルが出力形式どおりの結果を返せませんでした", true);
  }
  const errors = msg.errors.join(" / ").slice(0, 300);
  if (AUTH_HINT.test(errors)) {
    throw new ChunkError(`認証エラーの可能性があります。\`claude auth login\` を実行してください（詳細: ${errors}）`, false);
  }
  throw new ChunkError(`実行エラー（${msg.subtype}）${errors ? `: ${errors}` : ""}`, true);
}

export interface StructuredQueryParams {
  provider?: Provider;
  userPrompt: string;
  systemPrompt: string;
  model: string;
  effort: EffortLevel;
  /** 空の作業ディレクトリ（ツールは無効だが念のため隔離する） */
  cwd: string;
  signal: AbortSignal;
  queryFn?: QueryFn;
  onInit?: (init: InitMessage) => void;
}

export function buildQueryOptions(
  p: Pick<StructuredQueryParams, "systemPrompt" | "model" | "effort" | "cwd">,
  abortController: AbortController,
  schema: Record<string, unknown> = PROOFREAD_OUTPUT_SCHEMA,
): Options {
  return {
    systemPrompt: p.systemPrompt,
    // ~/.claude の settings.json（hooks含む）・CLAUDE.md・skills 等を読み込まない
    settingSources: [],
    skills: [],
    // claude.ai コネクタ等の MCP を読み込まない
    strictMcpConfig: true,
    // 組み込みツールを全て無効化（StructuredOutput のみ残る）
    tools: [],
    env: buildChildEnv(),
    outputFormat: { type: "json_schema", schema },
    model: p.model,
    effort: p.effort,
    maxTurns: 5,
    persistSession: false,
    cwd: p.cwd,
    abortController,
  };
}

export function proofreadChunk(p: StructuredQueryParams): Promise<ChunkResult> {
  return runStructuredQuery(p, ChunkResultSchema, "校正結果");
}

export async function runStructuredQuery<T>(p: StructuredQueryParams, schema: z.ZodType<T>, resultName: string): Promise<T> {
  if (p.signal.aborted) throw new ChunkError("中断されました", false);
  if (p.provider === "openai") {
    try { return await runCodexQuery(p, schema); }
    catch (e) {
      const message = (e as Error).message ?? String(e);
      throw new ChunkError(`Codex の実行に失敗しました: ${message}`, !/ログイン|分離設定|中断/.test(message));
    }
  }
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  p.signal.addEventListener("abort", onAbort, { once: true });
  try {
    const run = p.queryFn ?? sdkQuery;
    const outputSchema = z.toJSONSchema(schema, { target: "draft-7" });
    const messages = run({ prompt: p.userPrompt, options: buildQueryOptions(p, controller, outputSchema) });
    for await (const msg of messages) {
      if (msg.type === "system" && msg.subtype === "init") {
        p.onInit?.(msg);
        const problem = checkSession(msg);
        if (problem) {
          controller.abort();
          throw new ChunkError(problem, false);
        }
      } else if (msg.type === "result") {
        return interpretResult(msg, schema, resultName);
      }
    }
    throw new ChunkError("結果を受け取る前にClaude Codeが終了しました", true);
  } catch (e) {
    if (e instanceof ChunkError) throw e;
    if (p.signal.aborted) throw new ChunkError("中断されました", false);
    const message = (e as Error).message ?? String(e);
    if (AUTH_HINT.test(message)) {
      throw new ChunkError(`認証エラーの可能性があります。\`claude auth login\` を実行してください（詳細: ${message}）`, false);
    }
    throw new ChunkError(`Claude Code の実行に失敗しました: ${message}`, true);
  } finally {
    p.signal.removeEventListener("abort", onAbort);
  }
}
