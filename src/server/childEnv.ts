/**
 * Claude Code 子プロセスへ渡す環境変数を組み立てる。
 *
 * Agent SDK の `env` オプションは親の環境を「置き換える」ため、ここで明示的に組み立てる。
 * サブスクリプション以外の認証経路（APIキー、Bearerトークン、クラウドプロバイダ、profile等）と、
 * 親の Claude Code セッションから継承した変数を取り除く。
 */

/** 値があるとサブスク以外の認証・接続先に切り替わる変数 */
export const NON_SUBSCRIPTION_AUTH_VARS = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_AUTH_TOKEN",
  "ANTHROPIC_PROFILE",
  "ANTHROPIC_BASE_URL",
  "ANTHROPIC_FEDERATION_RULE_ID",
  "ANTHROPIC_ORGANIZATION_ID",
  "ANTHROPIC_IDENTITY_TOKEN",
  "ANTHROPIC_IDENTITY_TOKEN_FILE",
  "CLAUDE_CODE_USE_BEDROCK",
  "CLAUDE_CODE_USE_VERTEX",
  "CLAUDE_CODE_USE_FOUNDRY",
  "CLAUDE_CODE_USE_ANTHROPIC_AWS",
] as const;

/** サブスク認証として許可する CLAUDE_CODE_* 変数 */
const ALLOWED_CLAUDE_CODE_VARS = new Set(["CLAUDE_CODE_OAUTH_TOKEN"]);

function isStripped(name: string): boolean {
  if ((NON_SUBSCRIPTION_AUTH_VARS as readonly string[]).includes(name)) return true;
  if (name === "CLAUDECODE" || name === "CLAUDE_PID" || name === "CLAUDE_EFFORT") return true;
  if (name.startsWith("CLAUDE_CODE_") && !ALLOWED_CLAUDE_CODE_VARS.has(name)) return true;
  return false;
}

/** 起動時チェック用: 設定されているサブスク以外の認証系変数名を返す */
export function findNonSubscriptionAuthVars(env: NodeJS.ProcessEnv = process.env): string[] {
  return NON_SUBSCRIPTION_AUTH_VARS.filter((name) => {
    const value = env[name];
    return value !== undefined && value !== "";
  });
}

export function buildChildEnv(parent: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(parent)) {
    if (value === undefined || isStripped(name)) continue;
    env[name] = value;
  }
  // settingSources では止まらない入力を無効化する
  env.ENABLE_CLAUDEAI_MCP_SERVERS = "false";
  env.CLAUDE_CODE_DISABLE_AUTO_MEMORY = "1";
  env.CLAUDE_AGENT_SDK_CLIENT_APP = "proofreading-app/0.1.0";
  return env;
}
