import { copyFileSync, existsSync, mkdirSync, renameSync, unlinkSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import type { Provider } from "../server/providerConfig";

export const PROFILE_DIR = ".env.profiles";

export interface ProviderOption {
  id: Provider;
  label: string;
  envFile: string;
  exampleFile: string;
  loginHint: string;
}

export const PROVIDER_OPTIONS: readonly ProviderOption[] = [
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    envFile: ".env.anthropic",
    exampleFile: ".env.anthropic.example",
    loginHint: "claude auth login",
  },
  {
    id: "openai",
    label: "OpenAI (ChatGPT / Codex)",
    envFile: ".env.openai",
    exampleFile: ".env.openai.example",
    loginHint: "codex login",
  },
] as const;

export type ProviderStatus = Provider | "both" | "none";

export interface ProviderState {
  status: ProviderStatus;
  active: Record<Provider, boolean>;
  saved: Record<Provider, boolean>;
}

export type ActivatedSource = "existing" | "restored" | "example";

export interface SwitchResult {
  target: Provider;
  previousStatus: ProviderStatus;
  changed: boolean;
  activePath: string;
  archivedPath: string | null;
  archivedProvider: Provider | null;
  activatedSource: ActivatedSource;
}

export type KeyAction =
  | { type: "move"; delta: -1 | 1 }
  | { type: "confirm" }
  | { type: "select"; provider: Provider }
  | { type: "cancel" }
  | { type: "noop" };

export interface InteractiveInput {
  isTTY?: boolean;
  setRawMode?(mode: boolean): unknown;
  resume(): unknown;
  pause(): unknown;
  setEncoding?(encoding: BufferEncoding): unknown;
  on(event: "data", listener: (chunk: string | Buffer) => void): unknown;
  on(event: "end", listener: () => void): unknown;
  off(event: "data", listener: (chunk: string | Buffer) => void): unknown;
  off(event: "end", listener: () => void): unknown;
}

export interface InteractiveOutput {
  isTTY?: boolean;
  write(chunk: string): unknown;
}

export interface InteractiveSwitchResult {
  cancelled: boolean;
  result: SwitchResult | null;
}

export function getProviderOption(provider: Provider): ProviderOption {
  const option = PROVIDER_OPTIONS.find((item) => item.id === provider);
  if (!option) throw new Error(`未対応のプロバイダーです: ${provider}`);
  return option;
}

export function otherProvider(provider: Provider): Provider {
  return provider === "anthropic" ? "openai" : "anthropic";
}

export function activeEnvPath(directory: string, provider: Provider): string {
  return resolve(directory, `.env.${provider}`);
}

export function savedEnvPath(directory: string, provider: Provider): string {
  return resolve(directory, PROFILE_DIR, `.env.${provider}`);
}

export function exampleEnvPath(directory: string, provider: Provider): string {
  return resolve(directory, `.env.${provider}.example`);
}

/**
 * 現在の作業ディレクトリから上位へ辿ってリポジトリルートを探す。
 * 見つからない場合（例: npm link 経由で別ディレクトリから実行）はスクリプト配置元のルートを使う。
 */
export function resolveRepoRoot(cwd: string, fallbackDir: string): string {
  let current = resolve(cwd);
  while (true) {
    if (existsSync(exampleEnvPath(current, "anthropic")) && existsSync(exampleEnvPath(current, "openai"))) {
      return current;
    }
    const parent = dirname(current);
    if (parent === current) return resolve(fallbackDir);
    current = parent;
  }
}

export function detectProviderState(directory: string): ProviderState {
  const active: Record<Provider, boolean> = {
    anthropic: existsSync(activeEnvPath(directory, "anthropic")),
    openai: existsSync(activeEnvPath(directory, "openai")),
  };
  const saved: Record<Provider, boolean> = {
    anthropic: existsSync(savedEnvPath(directory, "anthropic")),
    openai: existsSync(savedEnvPath(directory, "openai")),
  };

  let status: ProviderStatus;
  if (active.anthropic && active.openai) status = "both";
  else if (active.anthropic) status = "anthropic";
  else if (active.openai) status = "openai";
  else status = "none";

  return { status, active, saved };
}

export function formatStatusLabel(status: ProviderStatus): string {
  switch (status) {
    case "anthropic":
      return "Anthropic (.env.anthropic が有効)";
    case "openai":
      return "OpenAI (.env.openai が有効)";
    case "both":
      return "両方存在 (.env.anthropic と .env.openai が競合)";
    case "none":
      return "未設定 (.env.anthropic / .env.openai のどちらも未作成)";
  }
}

function moveFile(src: string, dest: string): void {
  mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
  try {
    renameSync(src, dest);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code !== "EXDEV") throw err;
    copyFileSync(src, dest);
    unlinkSync(src);
  }
}

/**
 * 指定プロバイダーの .env.<provider> をリポジトリルートに有効化する。
 * 無効化する側のファイルは削除せず .env.profiles/ に退避する。
 */
export function switchProvider(directory: string, target: Provider): SwitchResult {
  const state = detectProviderState(directory);
  const other = otherProvider(target);
  const targetActive = activeEnvPath(directory, target);
  const targetSaved = savedEnvPath(directory, target);
  const targetExample = exampleEnvPath(directory, target);
  const otherActive = activeEnvPath(directory, other);
  const otherSaved = savedEnvPath(directory, other);

  if (state.status === target) {
    return {
      target,
      previousStatus: state.status,
      changed: false,
      activePath: targetActive,
      archivedPath: null,
      archivedProvider: null,
      activatedSource: "existing",
    };
  }

  // 退避の前に、復元元またはテンプレートが存在することを検証する
  if (!state.active[target] && !state.saved[target] && !existsSync(targetExample)) {
    throw new Error(`テンプレートファイルが見つかりません: ${targetExample}`);
  }

  let archivedPath: string | null = null;
  let archivedProvider: Provider | null = null;
  if (state.active[other]) {
    moveFile(otherActive, otherSaved);
    archivedPath = otherSaved;
    archivedProvider = other;
  }

  let activatedSource: ActivatedSource;
  if (state.active[target]) {
    activatedSource = "existing";
  } else if (state.saved[target]) {
    moveFile(targetSaved, targetActive);
    activatedSource = "restored";
  } else {
    copyFileSync(targetExample, targetActive);
    activatedSource = "example";
  }

  return {
    target,
    previousStatus: state.status,
    changed: true,
    activePath: targetActive,
    archivedPath,
    archivedProvider,
    activatedSource,
  };
}

export function formatSwitchResult(result: SwitchResult, directory: string): string {
  const option = getProviderOption(result.target);
  const relActive = relative(directory, result.activePath) || option.envFile;

  if (!result.changed) {
    return `すでに ${option.label}（${relActive}）が有効です。変更はありません。`;
  }

  const lines: string[] = [];
  if (result.archivedPath && result.archivedProvider) {
    const otherOpt = getProviderOption(result.archivedProvider);
    const relArchived = relative(directory, result.archivedPath);
    lines.push(`退避: ${otherOpt.envFile} → ${relArchived}`);
  }

  if (result.activatedSource === "existing") {
    lines.push(`有効化: ${option.label}（${relActive} を維持し競合を解消）`);
  } else if (result.activatedSource === "restored") {
    lines.push(`復元: ${PROFILE_DIR}/${option.envFile} → ${relActive}`);
    lines.push(`有効化: ${option.label}`);
  } else {
    lines.push(`初期作成: ${option.exampleFile} → ${relActive}`);
    lines.push(`有効化: ${option.label}`);
    lines.push(`案内: 必要に応じて ${relActive} の設定を確認し、未ログインの場合は \`${option.loginHint}\` を実行してください。`);
  }

  return lines.join("\n");
}

export function initialSelectedIndex(state: ProviderState): number {
  return state.status === "openai" ? 1 : 0;
}

export function parseKeyInput(chunk: string): KeyAction {
  if (chunk === "\x1b[A" || chunk === "\x1bOA" || chunk === "k" || chunk === "K") {
    return { type: "move", delta: -1 };
  }
  if (chunk === "\x1b[B" || chunk === "\x1bOB" || chunk === "j" || chunk === "J") {
    return { type: "move", delta: 1 };
  }
  if (chunk === "\r" || chunk === "\n") {
    return { type: "confirm" };
  }
  if (chunk === "1") {
    return { type: "select", provider: "anthropic" };
  }
  if (chunk === "2") {
    return { type: "select", provider: "openai" };
  }
  if (chunk === "q" || chunk === "Q" || chunk === "\x03" || chunk === "\x1b") {
    return { type: "cancel" };
  }
  return { type: "noop" };
}

function optionBadge(state: ProviderState, provider: Provider): string {
  if (state.status === "both") return " [現在存在・競合]";
  if (state.active[provider]) return " [現在有効]";
  if (state.saved[provider]) return " [退避済みから復元]";
  return " [.example から初期作成]";
}

export function renderMenu(state: ProviderState, selectedIndex: number): string {
  const lines = [
    "プロバイダー切替 (sw)",
    `現在の状態: ${formatStatusLabel(state.status)}`,
    "",
  ];

  PROVIDER_OPTIONS.forEach((option, index) => {
    const pointer = index === selectedIndex ? ">" : " ";
    const badge = optionBadge(state, option.id);
    lines.push(`${pointer} ${index + 1}) ${option.label} (${option.envFile})${badge}`);
  });

  lines.push("");
  lines.push("操作: ↑/↓ で選択・Enter で決定 / 1・2 で即時切替 / q・Ctrl+C でキャンセル");
  return lines.join("\n");
}

function parseLineSelection(line: string): Provider | "cancel" | null {
  const trimmed = line.trim().toLowerCase();
  if (trimmed === "1" || trimmed === "anthropic" || trimmed === "claude") return "anthropic";
  if (trimmed === "2" || trimmed === "openai" || trimmed === "codex") return "openai";
  if (trimmed === "" || trimmed === "q" || trimmed === "quit" || trimmed === "cancel") return "cancel";
  return null;
}

export async function runInteractiveSwitch(params: {
  directory: string;
  input: InteractiveInput;
  output: InteractiveOutput;
}): Promise<InteractiveSwitchResult> {
  const { directory, input, output } = params;
  const state = detectProviderState(directory);
  let selectedIndex = initialSelectedIndex(state);

  const canUseRawMode = Boolean(input.isTTY && typeof input.setRawMode === "function");

  if (!canUseRawMode) {
    output.write(`${renderMenu(state, selectedIndex)}\n番号 (1/2) または q を入力して Enter: `);
    const choice = await new Promise<Provider | "cancel">((resolveChoice) => {
      let buffer = "";
      const onData = (chunk: string | Buffer) => {
        buffer += typeof chunk === "string" ? chunk : chunk.toString("utf8");
        const nl = buffer.indexOf("\n");
        if (nl === -1) return;
        const line = buffer.slice(0, nl);
        const parsed = parseLineSelection(line);
        if (parsed === null) {
          buffer = buffer.slice(nl + 1);
          output.write("1、2、または q を入力してください: ");
          return;
        }
        cleanup();
        resolveChoice(parsed);
      };
      const onEnd = () => {
        cleanup();
        const parsed = parseLineSelection(buffer);
        resolveChoice(parsed ?? "cancel");
      };
      const cleanup = () => {
        input.off("data", onData);
        input.off("end", onEnd);
        input.pause();
      };
      input.setEncoding?.("utf8");
      input.resume();
      input.on("data", onData);
      input.on("end", onEnd);
    });

    if (choice === "cancel") {
      output.write("キャンセルしました（変更はありません）。\n");
      return { cancelled: true, result: null };
    }
    const result = switchProvider(directory, choice);
    output.write(`${formatSwitchResult(result, directory)}\n`);
    return { cancelled: false, result };
  }

  let renderedLines = 0;
  const draw = () => {
    const text = renderMenu(state, selectedIndex);
    if (renderedLines > 0 && output.isTTY) {
      output.write(`\x1b[${renderedLines}A\r\x1b[J`);
    }
    output.write(`${text}\n`);
    renderedLines = text.split("\n").length;
  };

  if (output.isTTY) output.write("\x1b[?25l");
  input.setRawMode?.(true);
  input.setEncoding?.("utf8");
  input.resume();
  draw();

  let selection: Provider | "cancel";
  try {
    selection = await new Promise<Provider | "cancel">((resolveSelection) => {
      const onData = (raw: string | Buffer) => {
        const chunk = typeof raw === "string" ? raw : raw.toString("utf8");
        const action = parseKeyInput(chunk);
        if (action.type === "move") {
          selectedIndex = (selectedIndex + action.delta + PROVIDER_OPTIONS.length) % PROVIDER_OPTIONS.length;
          draw();
          return;
        }
        if (action.type === "confirm") {
          const chosen = PROVIDER_OPTIONS[selectedIndex];
          cleanup();
          resolveSelection(chosen ? chosen.id : "cancel");
          return;
        }
        if (action.type === "select") {
          cleanup();
          resolveSelection(action.provider);
          return;
        }
        if (action.type === "cancel") {
          cleanup();
          resolveSelection("cancel");
        }
      };
      const onEnd = () => {
        cleanup();
        resolveSelection("cancel");
      };
      const cleanup = () => {
        input.off("data", onData);
        input.off("end", onEnd);
      };
      input.on("data", onData);
      input.on("end", onEnd);
    });
  } finally {
    input.setRawMode?.(false);
    input.pause();
    if (output.isTTY) output.write("\x1b[?25h");
  }

  if (selection === "cancel") {
    output.write("\nキャンセルしました（変更はありません）。\n");
    return { cancelled: true, result: null };
  }

  const result = switchProvider(directory, selection);
  output.write(`\n${formatSwitchResult(result, directory)}\n`);
  return { cancelled: false, result };
}
