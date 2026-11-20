import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { compilePatterns } from "../shared/hameln";
import { SettingsSchema, type Settings } from "../shared/schema";
import { OREGAIRU_SEED_ID, oregairuSeed } from "./defaults/oregairu";
import { DEFAULT_PROOFREADING_PROMPT } from "./prompt";

/** 既知タグ名の既定値。第三者解説で確認できたもののみ（要ユーザー補完） */
export const DEFAULT_KNOWN_TAGS = ["red", "text"];

export function defaultSettings(): Settings {
  return {
    version: 1,
    proofreadingPrompt: DEFAULT_PROOFREADING_PROMPT,
    works: [oregairuSeed()],
    activeWorkId: OREGAIRU_SEED_ID,
    markup: { knownTags: [...DEFAULT_KNOWN_TAGS], allowTagArgs: true, extraProtectedPatterns: [] },
    updatedAt: new Date(0).toISOString(),
  };
}

export type ValidationResult = { ok: true; settings: Settings } | { ok: false; errors: string[] };

export function validateSettings(input: unknown): ValidationResult {
  const parsed = SettingsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`),
    };
  }
  const s = parsed.data;
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const w of s.works) {
    if (ids.has(w.id)) errors.push(`作品IDが重複しています: ${w.id}`);
    ids.add(w.id);
  }
  if (s.activeWorkId !== null && !ids.has(s.activeWorkId)) errors.push(`選択中の作品が存在しません: ${s.activeWorkId}`);
  const { errors: regexErrors } = compilePatterns(s.markup.extraProtectedPatterns);
  for (const e of regexErrors) errors.push(`追加保護パターンが不正です: ${e}`);
  return errors.length ? { ok: false, errors } : { ok: true, settings: s };
}

export class SettingsStore {
  constructor(private readonly path: string) {}

  /** 毎回ファイルから読み込む（保存内容を次のリクエストから反映するため）。未作成ならシードを書き出す */
  async load(): Promise<Settings> {
    let raw: string;
    try {
      raw = await readFile(this.path, "utf8");
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") {
        const seeded = defaultSettings();
        await this.write(seeded);
        return seeded;
      }
      throw e;
    }
    try {
      const result = validateSettings(JSON.parse(raw));
      if (result.ok) return result.settings;
      console.error(`[settings] ${this.path} の内容が不正なため既定値を使用します:\n  ${result.errors.join("\n  ")}`);
    } catch (e) {
      console.error(`[settings] ${this.path} を読み込めないため既定値を使用します: ${(e as Error).message}`);
    }
    return defaultSettings();
  }

  async save(input: unknown): Promise<ValidationResult> {
    const result = validateSettings(input);
    if (!result.ok) return result;
    const settings = { ...result.settings, updatedAt: new Date().toISOString() };
    await this.write(settings);
    return { ok: true, settings };
  }

  private async write(settings: Settings): Promise<void> {
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, `${JSON.stringify(settings, null, 2)}\n`, "utf8");
    await rename(tmp, this.path);
  }
}
