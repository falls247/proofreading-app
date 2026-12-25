import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runCodexQuery } from "../src/server/codex";

const params = { userPrompt: "本文", systemPrompt: "校正", model: "gpt-test", effort: "medium" as const, cwd: "/tmp", signal: new AbortController().signal };
const schema = z.object({ suggestions: z.array(z.string()) });

function fake(accountType = "chatgpt", isolated = true) {
  const calls: Array<{ method: string; params: any }> = [];
  let closed = false;
  const factory = (event: (event: { method: string; params?: unknown }) => void) => ({
    transport: {
      async request(method: string, params: any) {
        calls.push({ method, params });
        if (method === "initialize") return {};
        if (method === "account/read") return { account: { type: accountType } };
        if (method === "thread/start") return { thread: { id: "thread" }, isolatedDynamicTools: isolated, modelProvider: "openai" };
        if (method === "turn/start") {
          event({ method: "item/completed", params: { threadId: "thread", turnId: "turn", item: { type: "agentMessage", text: '{"suggestions":["修正"]}' } } });
          event({ method: "turn/completed", params: { threadId: "thread", turn: { id: "turn", status: "completed" } } });
          return { turn: { id: "turn" } };
        }
        throw new Error("unexpected method");
      },
      notify() {},
    },
    close() { closed = true; },
  });
  return { factory, calls, isClosed: () => closed };
}

describe("Codex app-server", () => {
  it("認証と分離を検証して構造化結果を受け取る", async () => {
    const server = fake();
    await expect(runCodexQuery(params, schema, server.factory)).resolves.toEqual({ suggestions: ["修正"] });
    expect(server.calls.map((c) => c.method)).toEqual(["initialize", "account/read", "thread/start", "turn/start"]);
    expect(server.calls[2]!.params).toMatchObject({ isolatedDynamicTools: true, environments: [], ephemeral: true, sandbox: "read-only" });
    expect(server.calls[3]!.params).toMatchObject({ input: [{ type: "text", text: "本文" }], outputSchema: { type: "object" } });
    expect(server.isClosed()).toBe(true);
  });

  it.each([["apiKey", true], ["chatgpt", false]])("認証または分離が不正なら本文を送信しない", async (account, isolated) => {
    const server = fake(account, isolated);
    await expect(runCodexQuery(params, schema, server.factory)).rejects.toThrow();
    expect(server.calls.some((c) => c.method === "turn/start")).toBe(false);
    expect(server.isClosed()).toBe(true);
  });
});
