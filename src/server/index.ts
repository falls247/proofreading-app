import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { checkAccount, fetchAccountInfo } from "./account";
import { findNonSubscriptionAuthVars } from "./childEnv";
import { loadConfig } from "./config";
import { createApp } from "./routes";
import { SettingsStore } from "./settingsStore";
import { selectProvider } from "./providerConfig";

const HOST = "127.0.0.1";

const selected = selectProvider();
process.loadEnvFile(selected.path);

const authVars = findNonSubscriptionAuthVars();
if (selected.provider === "anthropic" && authVars.length > 0) {
  console.error(
    [
      "サブスクリプション以外の認証・接続先を指定する環境変数が設定されているため起動を中止しました。",
      `  該当: ${authVars.join(", ")}`,
      "  このアプリは Claude のサブスクリプション（claude auth login のログイン情報）専用です。",
      `  例: unset ${authVars.join(" ")}`,
    ].join("\n"),
  );
  process.exit(1);
}

const config = loadConfig(selected.provider);
const store = new SettingsStore(config.settingsPath);
await store.load(); // 初回起動時は既定設定（俺ガイルのプロファイル含む）を書き出す

const cwd = mkdtempSync(join(tmpdir(), "proofreading-app-"));

// ログイン中のアカウントを確認する（メッセージは送らないので利用枠は消費しない）
if (selected.provider === "anthropic") try {
  const info = await fetchAccountInfo(cwd);
  const result = checkAccount(info);
  if (result.error) {
    console.error(`サブスクリプション認証で動作していないため起動を中止しました: ${result.error}`);
    process.exit(1);
  }
  if (result.warning) console.warn(`[server] 警告: ${result.warning}`);
  else console.log(`[server] 認証: ${info.subscriptionType}（${info.apiProvider ?? "firstParty"}）`);
} catch (e) {
  console.warn(`[server] 警告: アカウント情報を取得できませんでした（校正時に認証を再確認します）: ${(e as Error).message}`);
}

const app = createApp({ config, store, cwd, provider: selected.provider });

if (process.env.NODE_ENV === "production") {
  const root = resolve("dist");
  app.use("/*", serveStatic({ root }));
  app.get("*", serveStatic({ root, path: "index.html" }));
}

serve({ fetch: app.fetch, hostname: HOST, port: config.port }, (info) => {
  console.log(`[server] http://${HOST}:${info.port} で待ち受け中（model=${config.model}, effort=${config.effort}）`);
  console.log(`[server] 設定ファイル: ${config.settingsPath}`);
});
