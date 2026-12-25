import { resolve } from "node:path";
import type { EffortLevel } from "@anthropic-ai/claude-agent-sdk";
import type { Provider } from "./providerConfig";

const EFFORTS: readonly EffortLevel[] = ["low", "medium", "high", "xhigh", "max"];

function intEnv(name: string, fallback: number, min: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} は ${min} 以上の整数で指定してください（現在: ${raw}）`);
  return n;
}

export interface AppConfig {
  model: string;
  effort: EffortLevel;
  chunkChars: number;
  concurrency: number;
  maxChars: number;
  port: number;
  settingsPath: string;
}

export function loadConfig(provider: Provider = "anthropic"): AppConfig {
  const effort = (process.env.PROOFREAD_EFFORT || "medium") as EffortLevel;
  if (!EFFORTS.includes(effort)) throw new Error(`PROOFREAD_EFFORT は ${EFFORTS.join(" / ")} のいずれかです`);
  return {
    model: process.env.PROOFREAD_MODEL || (provider === "openai" ? "gpt-6.3-astra" : "claude-opus-5-5"),
    effort,
    chunkChars: intEnv("CHUNK_CHARS", 3000, 200),
    concurrency: intEnv("CONCURRENCY", 2, 1),
    maxChars: intEnv("MAX_CHARS", 30000, 1),
    port: intEnv("PORT", 8791, 1),
    settingsPath: resolve(process.env.SETTINGS_PATH || "data/settings.json"),
  };
}
