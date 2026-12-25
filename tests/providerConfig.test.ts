import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { selectProvider } from "../src/server/providerConfig";

const dirs: string[] = [];
function directory() {
  const dir = mkdtempSync(join(tmpdir(), "provider-test-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("プロバイダー設定", () => {
  it.each(["anthropic", "openai"] as const)("%s の単独設定を選ぶ", (provider) => {
    const dir = directory();
    const path = join(dir, `.env.${provider}`);
    writeFileSync(path, "");
    expect(selectProvider(dir)).toEqual({ provider, path });
  });
  it("両方ある場合とどちらもない場合は拒否する", () => {
    const dir = directory();
    expect(() => selectProvider(dir)).toThrow("一つ用意");
    writeFileSync(join(dir, ".env.anthropic"), "");
    writeFileSync(join(dir, ".env.openai"), "");
    expect(() => selectProvider(dir)).toThrow("どちらか一方");
  });
});
