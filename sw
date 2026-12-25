#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = dirname(realpathSync(fileURLToPath(import.meta.url)));
const tsxCli = resolve(repoRoot, "node_modules/tsx/dist/cli.mjs");
const entry = resolve(repoRoot, "src/cli/sw.ts");

if (!existsSync(tsxCli)) {
  console.error("tsx が見つかりません。リポジトリルートで npm install（または npm ci）を実行してください。");
  process.exit(1);
}

// Ctrl+C は子プロセス側（raw mode / SIGINT）で処理する
process.on("SIGINT", () => {});

const result = spawnSync(process.execPath, [tsxCli, entry, ...process.argv.slice(2)], {
  stdio: "inherit",
});

if (result.error) {
  console.error(`sw の起動に失敗しました: ${result.error.message}`);
  process.exit(1);
}

process.exit(result.status ?? (result.signal ? 130 : 0));
