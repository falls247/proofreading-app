/**
 * Phase 0 スパイク: Agent SDK の実挙動を短文1件で確認する（サブスク枠を少量消費）。
 * 使い方: npm run spike [-- --model claude-opus-5-5] [-- --chars 3000]
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { query } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { buildChildEnv } from "../src/server/childEnv";

const args = process.argv.slice(2);
const argValue = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const model = argValue("--model") ?? "claude-opus-5-5";
const chars = Number(argValue("--chars") ?? "0");

const Result = z.object({
  suggestions: z.array(
    z.object({
      paragraphId: z.number().int(),
      original: z.string(),
      replacement: z.string(),
      reason: z.string(),
    }),
  ),
});

const base =
  "彼は駅に向かった。空は暗らく、雨が降りそうだった。\n「そうゆうことか」と|比企谷《ひきがや》は呟いた。";
let text = base;
if (chars > 0) {
  const filler = "\n　その日の放課後、奉仕部の部室には静かな時間が流れていた。窓の外では運動部の掛け声が響いている。";
  while (text.length < chars) text += filler;
}
const paragraphs = text.split("\n").map((p, i) => `<paragraph id="${i}">${p}</paragraph>`).join("\n");

const cwd = mkdtempSync(join(tmpdir(), "proofread-spike-"));
const started = Date.now();
const q = query({
  prompt: `次の本文の誤字脱字を指摘してください。\n<text>\n${paragraphs}\n</text>`,
  options: {
    systemPrompt: "あなたは日本語小説の校正者です。誤字脱字のみを提案として返してください。",
    settingSources: [],
    skills: [],
    strictMcpConfig: true,
    tools: [],
    env: buildChildEnv(),
    outputFormat: { type: "json_schema", schema: z.toJSONSchema(Result, { target: "draft-7" }) as Record<string, unknown> },
    model,
    effort: "medium",
    maxTurns: 5,
    persistSession: false,
    cwd,
  },
});

for await (const msg of q) {
  if (msg.type === "system" && msg.subtype === "init") {
    console.log("== init");
    console.log(
      JSON.stringify(
        {
          apiKeySource: msg.apiKeySource,
          model: msg.model,
          tools: msg.tools,
          mcp_servers: msg.mcp_servers,
          skills: msg.skills,
          plugins: msg.plugins,
          slash_commands_count: msg.slash_commands.length,
          slash_commands_sample: msg.slash_commands.slice(0, 10),
          agents: msg.agents,
          output_style: msg.output_style,
          cwd: msg.cwd,
          claude_code_version: msg.claude_code_version,
        },
        null,
        2,
      ),
    );
  } else if (msg.type === "assistant") {
    for (const block of msg.message.content) {
      if (block.type === "tool_use") console.log(`== tool_use: ${block.name}`);
      else if (block.type === "text") console.log(`== text: ${block.text.slice(0, 200)}`);
    }
  } else if (msg.type === "result") {
    console.log("== result");
    console.log(
      JSON.stringify(
        {
          subtype: msg.subtype,
          is_error: msg.is_error,
          num_turns: msg.num_turns,
          stop_reason: msg.stop_reason,
          duration_ms: msg.duration_ms,
          wall_ms: Date.now() - started,
          usage: msg.usage,
          structured_output: msg.subtype === "success" ? msg.structured_output : undefined,
          errors: msg.subtype !== "success" ? msg.errors : undefined,
          text_chars: text.length,
        },
        null,
        2,
      ),
    );
  }
}
