import { z } from "zod";
import { RpcProcess } from "./rpcProcess";
import { validateStructuredOutput } from "./structuredOutput";
import type { StructuredQueryParams } from "./proofreader";

type Event = { method: string; params?: unknown };
type Transport = { request(method: string, params: unknown, timeout?: number): Promise<unknown>; notify(method: string, params: unknown): void };
type ProcessHandle = { transport: Transport; close(): void };
type Factory = (onEvent: (event: Event) => void, onClose: (error: Error) => void) => ProcessHandle;

function record(value: unknown): Record<string, any> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Codex の応答形式が不正です");
  return value as Record<string, any>;
}

/** 認証情報を直接扱わず、app-server のアカウント状態だけを検証する。 */
export async function runCodexQuery<T>(p: StructuredQueryParams, schema: z.ZodType<T>, factory?: Factory): Promise<T> {
  const events: Event[] = [];
  let wake: (() => void) | undefined;
  let closed: Error | undefined;
  const process = (factory ?? ((onEvent, onClose) => new RpcProcess("codex", ["app-server"], p.cwd, p.signal, onEvent, onClose)))(
    (event) => { events.push(event); wake?.(); },
    (error) => { closed = error; wake?.(); },
  );
  const rpc = process.transport;
  const timeout = setTimeout(() => { closed = new Error("Codex の応答がタイムアウトしました"); wake?.(); }, 180_000);
  const abort = () => { closed = new Error("中断されました"); wake?.(); };
  p.signal.addEventListener("abort", abort, { once: true });
  try {
    if (p.signal.aborted) throw new Error("中断されました");
    await rpc.request("initialize", { clientInfo: { name: "proofreading_app", version: "0.1.0" }, capabilities: { experimentalApi: true } });
    rpc.notify("initialized", {});
    const account = record(await rpc.request("account/read", { refreshToken: false })).account;
    if (!account || account.type !== "chatgpt") throw new Error("ChatGPT サブスクリプションで Codex にログインしてください（codex login）");
    const started = record(await rpc.request("thread/start", {
      cwd: p.cwd, model: p.model, modelProvider: "openai", approvalPolicy: "never", sandbox: "read-only",
      ephemeral: true, isolatedDynamicTools: true, environments: [], dynamicTools: [],
      baseInstructions: p.systemPrompt, developerInstructions: "ツールを使わず、指定された形式で回答してください。",
    }));
    if (started.isolatedDynamicTools !== true || started.modelProvider !== "openai") throw new Error("Codex の安全な分離設定を確認できませんでした");
    const threadId = record(started.thread).id;
    if (typeof threadId !== "string") throw new Error("Codex のスレッド ID が不正です");
    const response = record(await rpc.request("turn/start", {
      threadId, input: [{ type: "text", text: p.userPrompt, text_elements: [] }],
      effort: p.effort, outputSchema: z.toJSONSchema(schema, { target: "draft-7" }),
    }));
    const turnId = record(response.turn).id;
    if (typeof turnId !== "string") throw new Error("Codex のターン ID が不正です");
    let output: string | undefined;
    for (;;) {
      while (events.length) {
        const event = events.shift()!;
        if (event.method !== "item/completed" && event.method !== "turn/completed") continue;
        const data = record(event.params);
        if (data.threadId !== threadId) continue;
        if (event.method === "item/completed" && data.turnId === turnId) {
          const item = record(data.item);
          if (item.type === "agentMessage" && typeof item.text === "string") output = item.text;
        }
        if (event.method === "turn/completed") {
          const turn = record(data.turn);
          if (turn.id !== turnId) continue;
          if (turn.status !== "completed") {
            const detail = turn.error && typeof turn.error.message === "string" ? `: ${turn.error.message.slice(0, 300)}` : "";
            throw new Error(`Codex の実行が完了しませんでした: ${turn.status}${detail}`);
          }
          if (output === undefined) throw new Error("Codex の出力を受け取れませんでした");
          return validateStructuredOutput(JSON.parse(output), schema);
        }
      }
      if (closed) throw closed;
      await new Promise<void>((resolve) => { wake = resolve; });
      wake = undefined;
    }
  } finally {
    clearTimeout(timeout);
    p.signal.removeEventListener("abort", abort);
    process.close();
  }
}
