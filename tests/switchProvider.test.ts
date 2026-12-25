import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  PROFILE_DIR,
  activeEnvPath,
  detectProviderState,
  parseKeyInput,
  resolveRepoRoot,
  runInteractiveSwitch,
  savedEnvPath,
  switchProvider,
  type InteractiveInput,
} from "../src/cli/switchProvider";
import { selectProvider } from "../src/server/providerConfig";

const dirs: string[] = [];

function createWorkspace(options: { withExamples?: boolean } = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "sw-test-"));
  dirs.push(dir);
  if (options.withExamples !== false) {
    writeFileSync(join(dir, ".env.anthropic.example"), "PROOFREAD_MODEL=claude-opus-5-5\nPORT=8791\n");
    writeFileSync(join(dir, ".env.openai.example"), "PROOFREAD_MODEL=gpt-6.2-sol\nPORT=8791\n");
  }
  return dir;
}

function createMockTtyInput(): {
  stream: PassThrough & InteractiveInput;
  setRawMode: ReturnType<typeof vi.fn>;
} {
  const stream = new PassThrough() as PassThrough & InteractiveInput;
  const setRawMode = vi.fn();
  stream.isTTY = true;
  stream.setRawMode = setRawMode;
  return { stream, setRawMode };
}

function createMockOutput() {
  let text = "";
  return {
    isTTY: true,
    write(chunk: string) {
      text += chunk;
      return true;
    },
    getText() {
      return text;
    },
  };
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("switchProvider ロジック", () => {
  it("現在の状態（anthropic / openai / both / none）を判定できる", () => {
    const dir = createWorkspace();
    expect(detectProviderState(dir).status).toBe("none");

    writeFileSync(activeEnvPath(dir, "anthropic"), "A=1\n");
    expect(detectProviderState(dir).status).toBe("anthropic");

    writeFileSync(activeEnvPath(dir, "openai"), "O=1\n");
    expect(detectProviderState(dir).status).toBe("both");

    rmSync(activeEnvPath(dir, "anthropic"));
    expect(detectProviderState(dir).status).toBe("openai");
  });

  it("初回切替時は .env.<provider>.example から初期作成する", () => {
    const dir = createWorkspace();
    const res = switchProvider(dir, "openai");

    expect(res.changed).toBe(true);
    expect(res.previousStatus).toBe("none");
    expect(res.activatedSource).toBe("example");
    expect(res.archivedPath).toBeNull();
    expect(readFileSync(activeEnvPath(dir, "openai"), "utf8")).toBe("PROOFREAD_MODEL=gpt-6.2-sol\nPORT=8791\n");
    expect(selectProvider(dir).provider).toBe("openai");
  });

  it("anthropic ⇔ openai の往復切替で双方の設定値・秘密情報が退避・復元され保持される", () => {
    const dir = createWorkspace();
    const anthropicCustom = "PROOFREAD_MODEL=claude-sonnet-5-5\nCUSTOM_SECRET=anth-secret-123\n";
    const openaiCustom = "PROOFREAD_MODEL=gpt-5.4-mini\nCUSTOM_SECRET=openai-secret-456\n";

    writeFileSync(activeEnvPath(dir, "anthropic"), anthropicCustom);

    // anthropic -> openai（初回は example から作成、anthropic は退避）
    const toOpenai = switchProvider(dir, "openai");
    expect(toOpenai.changed).toBe(true);
    expect(toOpenai.activatedSource).toBe("example");
    expect(toOpenai.archivedProvider).toBe("anthropic");
    expect(existsSync(activeEnvPath(dir, "anthropic"))).toBe(false);
    expect(readFileSync(savedEnvPath(dir, "anthropic"), "utf8")).toBe(anthropicCustom);
    expect(selectProvider(dir).provider).toBe("openai");

    // openai 側を編集
    writeFileSync(activeEnvPath(dir, "openai"), openaiCustom);

    // openai -> anthropic（退避済み anthropic を復元、openai を退避）
    const backToAnthropic = switchProvider(dir, "anthropic");
    expect(backToAnthropic.changed).toBe(true);
    expect(backToAnthropic.activatedSource).toBe("restored");
    expect(backToAnthropic.archivedProvider).toBe("openai");
    expect(existsSync(activeEnvPath(dir, "openai"))).toBe(false);
    expect(existsSync(savedEnvPath(dir, "anthropic"))).toBe(false);
    expect(readFileSync(activeEnvPath(dir, "anthropic"), "utf8")).toBe(anthropicCustom);
    expect(readFileSync(savedEnvPath(dir, "openai"), "utf8")).toBe(openaiCustom);
    expect(selectProvider(dir).provider).toBe("anthropic");

    // anthropic -> openai（編集済み openai を復元）
    const backToOpenai = switchProvider(dir, "openai");
    expect(backToOpenai.changed).toBe(true);
    expect(backToOpenai.activatedSource).toBe("restored");
    expect(readFileSync(activeEnvPath(dir, "openai"), "utf8")).toBe(openaiCustom);
    expect(readFileSync(savedEnvPath(dir, "anthropic"), "utf8")).toBe(anthropicCustom);
    expect(selectProvider(dir).provider).toBe("openai");
  });

  it("両方存在する競合状態から選ぶと、非選択側を退避して選択側だけを残し再切替で復元できる", () => {
    const dir = createWorkspace();
    writeFileSync(activeEnvPath(dir, "anthropic"), "ANTHROPIC_KEEP=yes\n");
    writeFileSync(activeEnvPath(dir, "openai"), "OPENAI_ARCHIVE=yes\n");

    const res = switchProvider(dir, "anthropic");
    expect(res.changed).toBe(true);
    expect(res.previousStatus).toBe("both");
    expect(res.activatedSource).toBe("existing");
    expect(res.archivedProvider).toBe("openai");
    expect(readFileSync(activeEnvPath(dir, "anthropic"), "utf8")).toBe("ANTHROPIC_KEEP=yes\n");
    expect(existsSync(activeEnvPath(dir, "openai"))).toBe(false);
    expect(readFileSync(savedEnvPath(dir, "openai"), "utf8")).toBe("OPENAI_ARCHIVE=yes\n");
    expect(selectProvider(dir).provider).toBe("anthropic");

    // 後から openai に切り替えると退避していた内容が復元される
    const next = switchProvider(dir, "openai");
    expect(next.activatedSource).toBe("restored");
    expect(readFileSync(activeEnvPath(dir, "openai"), "utf8")).toBe("OPENAI_ARCHIVE=yes\n");
    expect(readFileSync(savedEnvPath(dir, "anthropic"), "utf8")).toBe("ANTHROPIC_KEEP=yes\n");
  });

  it("すでに選択先のみが有効な場合は何も変更しない", () => {
    const dir = createWorkspace();
    writeFileSync(activeEnvPath(dir, "anthropic"), "KEEP=1\n");

    const res = switchProvider(dir, "anthropic");
    expect(res.changed).toBe(false);
    expect(res.archivedPath).toBeNull();
    expect(readFileSync(activeEnvPath(dir, "anthropic"), "utf8")).toBe("KEEP=1\n");
    expect(existsSync(join(dir, PROFILE_DIR))).toBe(false);
  });

  it("テンプレートが存在しない場合は既存ファイルを退避せずにエラー終了する", () => {
    const dir = createWorkspace({ withExamples: false });
    writeFileSync(activeEnvPath(dir, "anthropic"), "KEEP=1\n");

    expect(() => switchProvider(dir, "openai")).toThrow("テンプレートファイルが見つかりません");
    expect(readFileSync(activeEnvPath(dir, "anthropic"), "utf8")).toBe("KEEP=1\n");
    expect(existsSync(savedEnvPath(dir, "anthropic"))).toBe(false);
  });

  it(".gitignore に退避先 .env.profiles/ と各 .env.* が記載されている", () => {
    const repoRoot = resolve(import.meta.dirname, "..");
    const lines = readFileSync(join(repoRoot, ".gitignore"), "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim());

    expect(lines).toContain(`${PROFILE_DIR}/`);
    expect(lines).toContain(".env.anthropic");
    expect(lines).toContain(".env.openai");
  });

  it("resolveRepoRoot はサブディレクトリからルートを辿り、外部からは fallbackDir を返す", () => {
    const dir = createWorkspace();
    const nested = join(dir, "src", "cli");
    mkdirSync(nested, { recursive: true });
    const outside = createWorkspace({ withExamples: false });

    expect(resolveRepoRoot(nested, outside)).toBe(dir);
    expect(resolveRepoRoot(outside, dir)).toBe(dir);
  });
});

describe("対話 UI (runInteractiveSwitch / parseKeyInput)", () => {
  it("矢印キー（↑/↓）+ Enter でプロバイダーを切り替えられる", async () => {
    const dir = createWorkspace();
    writeFileSync(activeEnvPath(dir, "anthropic"), "MODEL=claude\n");
    const { stream, setRawMode } = createMockTtyInput();
    const output = createMockOutput();

    const promise = runInteractiveSwitch({ directory: dir, input: stream, output });
    stream.write("\x1b[B"); // ↓ で OpenAI へ移動
    stream.write("\r"); // Enter で確定
    const res = await promise;

    expect(res.cancelled).toBe(false);
    expect(res.result?.target).toBe("openai");
    expect(existsSync(activeEnvPath(dir, "openai"))).toBe(true);
    expect(readFileSync(savedEnvPath(dir, "anthropic"), "utf8")).toBe("MODEL=claude\n");
    expect(setRawMode).toHaveBeenNthCalledWith(1, true);
    expect(setRawMode).toHaveBeenLastCalledWith(false);
    expect(output.getText()).toContain("現在の状態: Anthropic");
  });

  it("数字キー 1 / 2 で即時切替できる", async () => {
    const dir = createWorkspace();
    const { stream } = createMockTtyInput();
    const output = createMockOutput();

    const promise = runInteractiveSwitch({ directory: dir, input: stream, output });
    stream.write("2");
    const res = await promise;

    expect(res.cancelled).toBe(false);
    expect(res.result?.target).toBe("openai");
    expect(selectProvider(dir).provider).toBe("openai");
  });

  it.each([
    ["q キー", "q"],
    ["Ctrl+C", "\x03"],
  ])("%s でキャンセルするとファイル構成を一切変更しない", async (_label, key) => {
    const dir = createWorkspace();
    writeFileSync(activeEnvPath(dir, "anthropic"), "DO_NOT_TOUCH=1\n");
    writeFileSync(activeEnvPath(dir, "openai"), "DO_NOT_TOUCH=2\n");
    const { stream, setRawMode } = createMockTtyInput();
    const output = createMockOutput();

    const promise = runInteractiveSwitch({ directory: dir, input: stream, output });
    stream.write(key);
    const res = await promise;

    expect(res.cancelled).toBe(true);
    expect(res.result).toBeNull();
    expect(readFileSync(activeEnvPath(dir, "anthropic"), "utf8")).toBe("DO_NOT_TOUCH=1\n");
    expect(readFileSync(activeEnvPath(dir, "openai"), "utf8")).toBe("DO_NOT_TOUCH=2\n");
    expect(existsSync(join(dir, PROFILE_DIR))).toBe(false);
    expect(setRawMode).toHaveBeenLastCalledWith(false);
    expect(output.getText()).toContain("キャンセルしました");
  });

  it("キー入力パーサーが矢印・数字・キャンセルを正しく解釈する", () => {
    expect(parseKeyInput("\x1b[A")).toEqual({ type: "move", delta: -1 });
    expect(parseKeyInput("\x1b[B")).toEqual({ type: "move", delta: 1 });
    expect(parseKeyInput("\r")).toEqual({ type: "confirm" });
    expect(parseKeyInput("1")).toEqual({ type: "select", provider: "anthropic" });
    expect(parseKeyInput("2")).toEqual({ type: "select", provider: "openai" });
    expect(parseKeyInput("q")).toEqual({ type: "cancel" });
    expect(parseKeyInput("\x03")).toEqual({ type: "cancel" });
  });
});
