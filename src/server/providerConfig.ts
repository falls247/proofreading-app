import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { Provider } from "../shared/schema";

export type { Provider };

/** 起動時にプロバイダーを確定する。両方ある場合は設定の曖昧さを拒否する。 */
export function selectProvider(directory = process.cwd()): { provider: Provider; path: string } {
  const anthropic = resolve(directory, ".env.anthropic");
  const openai = resolve(directory, ".env.openai");
  const hasAnthropic = existsSync(anthropic);
  const hasOpenai = existsSync(openai);
  if (hasAnthropic === hasOpenai) {
    throw new Error(hasAnthropic
      ? ".env.anthropic と .env.openai の両方が存在します。どちらか一方だけにしてください"
      : ".env.anthropic または .env.openai を一つ用意してください");
  }
  return hasAnthropic ? { provider: "anthropic", path: anthropic } : { provider: "openai", path: openai };
}
