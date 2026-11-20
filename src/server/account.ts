import { query as sdkQuery, type AccountInfo, type SDKUserMessage } from "@anthropic-ai/claude-agent-sdk";
import { buildQueryOptions, type QueryFn } from "./proofreader";

/**
 * 起動時のアカウント確認。メッセージを送らずに Claude Code を起動し、ログイン中のアカウント情報だけを取得する
 * （モデルへのリクエストは発生しない）。
 */
export async function fetchAccountInfo(cwd: string, timeoutMs = 30000): Promise<AccountInfo> {
  const controller = new AbortController();
  // 何も送らない入力ストリーム（中断されるまで待つ）
  async function* idle(): AsyncGenerator<SDKUserMessage> {
    await new Promise<void>((resolve) => controller.signal.addEventListener("abort", () => resolve(), { once: true }));
  }
  const q = sdkQuery({
    prompt: idle(),
    options: buildQueryOptions({ systemPrompt: "", model: "claude-opus-5-5", effort: "low", cwd }, controller),
  });
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await q.accountInfo();
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
}

export interface AccountCheck {
  /** 起動を中止すべき問題 */
  error: string | null;
  /** 起動は続けるが知らせるべき点 */
  warning: string | null;
}

/** サブスクリプション（claude.ai ログイン）で動いているかを判定する */
export function checkAccount(info: AccountInfo): AccountCheck {
  if (info.apiProvider && info.apiProvider !== "firstParty") {
    return { error: `接続先が Anthropic 直結ではありません（${info.apiProvider}）`, warning: null };
  }
  if (info.apiKeySource && info.apiKeySource !== "none") {
    return { error: `APIキーが使われています（${info.apiKeySource}）`, warning: null };
  }
  if (!info.subscriptionType) {
    // claude setup-token のトークン等では契約種別が返らないことがあるため警告にとどめる
    return {
      error: null,
      warning: "契約種別を確認できませんでした。未ログインの場合は claude auth login を実行してください",
    };
  }
  return { error: null, warning: null };
}

export type { QueryFn };
