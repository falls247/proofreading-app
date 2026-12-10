import { z } from "zod";
import { CONTINUATION_LIMITS, type ContinuationMode } from "../shared/continuation";

// ---- 続きの提案の操作設定（このブラウザだけに保存。失敗しても動作は継続） ----
// 生成を実行した時点の生成位置と文量を保存し、次に画面を開いたときの初期値にする。
// 展開の指示は「今回の」指示なので保存しない。

const STORAGE_KEY = "proofreading-app:continuation:v1";

export interface ContinuationPrefs {
  mode: ContinuationMode;
  targetChars: number;
}

export const DEFAULT_CONTINUATION_PREFS: ContinuationPrefs = {
  mode: "cursor",
  targetChars: CONTINUATION_LIMITS.defaultChars,
};

// 項目ごとに検証し、不正な項目だけ既定値に戻す
const PrefsSchema = z.object({
  mode: z.enum(["end", "cursor"]).catch(DEFAULT_CONTINUATION_PREFS.mode),
  targetChars: z.number().int().min(CONTINUATION_LIMITS.minChars).max(CONTINUATION_LIMITS.maxChars)
    .catch(DEFAULT_CONTINUATION_PREFS.targetChars),
});

export function parseContinuationPrefs(raw: string | null): ContinuationPrefs {
  if (!raw) return { ...DEFAULT_CONTINUATION_PREFS };
  try {
    const parsed = PrefsSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : { ...DEFAULT_CONTINUATION_PREFS };
  } catch {
    return { ...DEFAULT_CONTINUATION_PREFS };
  }
}

export function loadContinuationPrefs(): ContinuationPrefs {
  try {
    return parseContinuationPrefs(globalThis.localStorage?.getItem(STORAGE_KEY) ?? null);
  } catch {
    return { ...DEFAULT_CONTINUATION_PREFS };
  }
}

export function saveContinuationPrefs(prefs: ContinuationPrefs): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // 容量超過やプライベートモードでは保存しない
  }
}
