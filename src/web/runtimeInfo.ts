import type { EffortLevel, Provider, RuntimeConfig } from "../shared/schema";
import type { ReviewMeta } from "./state";

export const PROVIDER_LABELS: Record<Provider, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
};

export function formatProvider(provider: Provider): string {
  return PROVIDER_LABELS[provider];
}

export function formatExecutionSummary(info: {
  provider?: Provider;
  model: string;
  effort?: EffortLevel;
}): string {
  const parts: string[] = [];
  if (info.provider) parts.push(formatProvider(info.provider));
  parts.push(info.model);
  if (info.effort) parts.push(`effort: ${info.effort}`);
  return parts.join(" / ");
}

/**
 * ヘッダーに表示する現在のモデル情報と重複しないよう、
 * 校正画面のツールバーに出すべき実行時モデル情報だけを返す。
 */
export function reviewToolbarRuntimeLabel(
  meta: Pick<ReviewMeta, "model" | "effort" | "provider">,
  current: RuntimeConfig | null,
): string | null {
  if (!current) return formatExecutionSummary(meta);
  const sameModel = meta.model === current.model;
  const sameEffort = meta.effort === undefined || meta.effort === current.effort;
  const sameProvider = meta.provider === undefined || meta.provider === current.provider;
  if (sameModel && sameEffort && sameProvider) return null;
  return `実行時: ${formatExecutionSummary(meta)}`;
}
