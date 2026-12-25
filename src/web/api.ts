import { ContinuationResultSchema, type ContinuationEvent, type ContinuationRequest } from "../shared/continuation";
import {
  RuntimeConfigSchema,
  type ProofreadEvent,
  type ProofreadRequest,
  type RuntimeConfig,
  type Settings,
  type SettingsResponse,
} from "../shared/schema";

export async function fetchConfig(): Promise<RuntimeConfig> {
  const res = await fetch("/api/config");
  if (!res.ok) throw new Error(`実行設定を取得できませんでした（HTTP ${res.status}）`);
  const parsed = RuntimeConfigSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new Error("実行設定の形式が不正です");
  return parsed.data;
}

export async function fetchSettings(): Promise<SettingsResponse> {
  const res = await fetch("/api/settings");
  if (!res.ok) throw new Error(`設定を取得できませんでした（HTTP ${res.status}）`);
  return (await res.json()) as SettingsResponse;
}

export type SaveResult = { ok: true; settings: Settings } | { ok: false; errors: string[] };

export async function saveSettings(settings: Settings): Promise<SaveResult> {
  const res = await fetch("/api/settings", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(settings),
  });
  const body = (await res.json().catch(() => ({}))) as { settings?: Settings; errors?: string[] };
  if (res.ok && body.settings) return { ok: true, settings: body.settings };
  return { ok: false, errors: body.errors ?? [`保存に失敗しました（HTTP ${res.status}）`] };
}

/**
 * 校正を実行し、SSE形式のレスポンスを逐次パースして onEvent に渡す。
 * EventSource は POST できないため fetch + ReadableStream で読む。
 */
async function streamEvents<T>(
  path: string,
  body: unknown,
  onEvent: (ev: T) => void,
  signal: AbortSignal,
  errorLabel: string,
): Promise<void> {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `${errorLabel}（HTTP ${res.status}）`);
  }
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const frames = buffer.split(/\r?\n\r?\n/);
    buffer = frames.pop() ?? "";
    for (const frame of frames) {
      const data = frame
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).replace(/^ /, ""))
        .join("\n");
      if (data) onEvent(JSON.parse(data) as T);
    }
  }
}

export function streamProofread(body: ProofreadRequest, onEvent: (ev: ProofreadEvent) => void, signal: AbortSignal): Promise<void> {
  return streamEvents("/api/proofread", body, onEvent, signal, "校正を開始できませんでした");
}

export async function generateContinuations(body: ContinuationRequest, signal: AbortSignal): Promise<string[]> {
  let event: ContinuationEvent | undefined;
  await streamEvents<ContinuationEvent>("/api/continuation", body, (next) => {
    event = next;
  }, signal, "候補の生成を開始できませんでした");
  if (event?.type === "error") throw new Error(event.message);
  const result = ContinuationResultSchema.safeParse(event);
  if (!result.success) throw new Error("候補を受信できませんでした。再試行してください");
  return result.data.candidates;
}
