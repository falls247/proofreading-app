import type { ProofreadEvent, ProofreadRequest, Settings, SettingsResponse } from "../shared/schema";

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
export async function streamProofread(
  body: ProofreadRequest,
  onEvent: (ev: ProofreadEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch("/api/proofread", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok || !res.body) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `校正を開始できませんでした（HTTP ${res.status}）`);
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
      if (data) onEvent(JSON.parse(data) as ProofreadEvent);
    }
  }
}
