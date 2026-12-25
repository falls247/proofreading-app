import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveRepoRoot, runInteractiveSwitch } from "./switchProvider";

const scriptRepoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

if (process.argv.includes("--help") || process.argv.includes("-h")) {
  console.log([
    "使い方: ./sw (または npm run sw / npm link 後は sw)",
    "",
    "リポジトリルートの .env.anthropic と .env.openai を対話的に切り替えます。",
    "無効化する側の設定ファイルは削除せず .env.profiles/ に退避します。",
    "",
    "操作:",
    "  ↑ / ↓ + Enter  選択して切替",
    "  1 / 2          Anthropic / OpenAI へ即時切替",
    "  q / Ctrl+C     変更せずキャンセル",
  ].join("\n"));
  process.exit(0);
}

const directory = resolveRepoRoot(process.cwd(), scriptRepoRoot);

try {
  await runInteractiveSwitch({
    directory,
    input: process.stdin,
    output: process.stdout,
  });
} catch (err) {
  console.error(`エラー: ${(err as Error).message}`);
  process.exit(1);
}
