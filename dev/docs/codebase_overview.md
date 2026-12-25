# コードベース概要

| 文書 | 内容 | 読むとき |
| --- | --- | --- |
| codebase_overview.md | 実装の入口と変更時の注意 | 改修・調査の開始時 |
| novel-continuation.md | 続きの提案の仕様 | 続き生成を改修するとき |
| app_flow.html | 画面と処理の流れ | 画面の動きを確認するとき |

目次:
- 位置づけ — この文書の範囲
- 全体像 — 依存の方向
- ファイルマップ — 主な入口
- 処理の流れ — 起動から校正まで
- スレッド規約 — 並行処理の扱い
- 改修レシピ — 変更の入口
- テスト対応表 — 検証対象
- 落とし穴 — 認証と設定の制約
- 調べ方 — 限定した検索方法
- 更新ルール — 文書を直す条件

## 位置づけ

開発者向けの調査起点。仕様と実装が異なる場合は実装を正とする。

## 全体像

ブラウザーの React 画面がローカル Hono サーバーへ要求し、サーバーが校正処理と外部モデル呼び出しを担当する。共有スキーマは両方から参照する。

## ファイルマップ

- `sw` / `src/cli`: プロバイダー切替 CLI（`switchProvider.ts`、`sw.ts`）。
- `src/web`: 画面。
- `src/server`: 起動、設定、API とモデル処理。
- `src/shared`: スキーマと共通処理。
- `tests`: 各層のテスト。

## 処理の流れ

プロバイダー切替はルート `sw`（`bin.sw`）または `npm run sw` から `src/cli/sw.ts` を起動し、`switchProvider.ts` の `detectProviderState`・`runInteractiveSwitch`・`switchProvider` が `.env.anthropic` と `.env.openai` を `.env.profiles/` への退避・復元で非破壊に切り替える。サーバー起動時は `index.ts` の `selectProvider` が設定ファイルを確定し、`loadConfig` と `SettingsStore.load` を経て `createApp` を起動する。画面の初期読み込み時は `App.tsx` が `GET /api/settings` と `GET /api/config`（`provider`・`model`・`effort` を返す読み取り専用 API）を取得し、ヘッダーに現在使用中の実行設定を表示する（取得失敗時は表示を省き動作を継続する）。校正要求は `routes.ts` の `proofreadChunk`、続き生成は `runStructuredQuery` に渡る。OpenAI は `codex.ts` の `runCodexQuery` から `rpcProcess.ts` と `rpcTransport.ts` を介して app-server に接続する。本文送信前に ChatGPT 認証とツール隔離を確認し、構造化出力を検証する。Claude は `buildQueryOptions` で子プロセスを制限し、`checkSession` で認証とツールを検証する。

## スレッド規約

校正チャンクは `runPool` が設定された並列数で処理する。接続の中断は `AbortSignal` で伝播し、同一要求中の設定は開始時点の値を使う。

## 改修レシピ

| やりたいこと | 触る場所（順に） | 注意・テスト |
| --- | --- | --- |
| プロバイダーを追加する | `providerConfig.ts` → `src/cli/switchProvider.ts` → `index.ts` → `proofreader.ts` | 認証とツールの分離、`.gitignore` への退避先・設定ファイル登録を確認する |
| プロバイダー切替 CLI を変更する | `src/cli/switchProvider.ts` → `src/cli/sw.ts` → `sw` | 退避先 `.env.profiles/` で既存設定を消さないこととキャンセル時無変更を `tests/switchProvider.test.ts` で確認する |
| 校正結果を変更する | `shared/schema.ts` → `proofreader.ts` → `routes.ts` | スキーマ検証と位置特定を確認する |

## テスト対応表

| 対象 | テスト |
| --- | --- |
| プロバイダーの選択 | `tests/providerConfig.test.ts` |
| プロバイダー切替 CLI | `tests/switchProvider.test.ts` |
| 構造化出力 | `tests/structuredOutput.test.ts` |
| RPC 通信 | `tests/rpcTransport.test.ts`、`tests/rpcProcess.test.ts` |
| Codex 接続 | `tests/codex.test.ts` |
| 校正・認証・API | `tests/server.test.ts` |
| 画面状態・実行設定表示 | `tests/state.test.ts` |

## 落とし穴

- プロバイダー切替ツール `sw` は無効化側の `.env.*` を削除せず `.env.profiles/` へ移動・退避する。秘密情報の誤コミットを防ぐため `.env.profiles/`・`.env.anthropic`・`.env.openai` を `.gitignore` から外さないこと。
- Codex は実験的な隔離スレッドを利用する。サーバーが隔離設定を受理しない場合、本文を送らずに失敗させる。認証情報と任意ツールの混入を防ぐ既存の検査を維持する。

## 調べ方

目次から対象を選び、`rg -n "^##" dev/docs/codebase_overview.md` で節を特定して読む。追加の検索は対象ディレクトリに絞る。

## 更新ルール

ファイル構成、処理の流れ、並行処理、永続化、改修手順またはテストを変更したら、この文書も更新する。
