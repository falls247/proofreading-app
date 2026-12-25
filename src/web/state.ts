import { buildConflictMap } from "../shared/apply";
import type { EffortLevel, LocatedSuggestion, ProofreadEvent, Provider, UnlocatedSuggestion } from "../shared/schema";

export type Decision = "pending" | "accepted" | "rejected";

export interface ChunkState {
  fromParagraph: number;
  toParagraph: number;
  status: "queued" | "running" | "done" | "error";
  message?: string;
  retryable?: boolean;
}

export interface ReviewMeta {
  workId: string | null;
  workTitle: string | null;
  settingsUpdatedAt: string;
  model: string;
  effort?: EffortLevel;
  provider?: Provider;
  startedAt: string;
}

export interface AppState {
  draft: string;
  phase: "input" | "review";
  /** 校正に送信した本文。オフセットの唯一の基準 */
  text: string;
  suggestions: LocatedSuggestion[];
  unlocated: UnlocatedSuggestion[];
  decisions: Record<string, Decision>;
  ackedNotices: Record<string, true>;
  chunks: ChunkState[];
  meta: ReviewMeta | null;
  running: boolean;
  dropped: { markup: number; protectedTerm: number; duplicate: number };
  fatalError: string | null;
}

export const initialState: AppState = {
  draft: "",
  phase: "input",
  text: "",
  suggestions: [],
  unlocated: [],
  decisions: {},
  ackedNotices: {},
  chunks: [],
  meta: null,
  running: false,
  dropped: { markup: 0, protectedTerm: 0, duplicate: 0 },
  fatalError: null,
};

export type Action =
  | { type: "set_draft"; draft: string }
  | { type: "start_review"; text: string }
  | { type: "start_retry"; fromParagraph: number; toParagraph: number }
  | { type: "event"; event: ProofreadEvent; startedAt?: string }
  | { type: "stream_end"; error?: string }
  | { type: "decide"; ids: string[]; decision: Decision }
  | { type: "ack_notice"; id: string; acked: boolean }
  | { type: "back_to_input" }
  | { type: "restore"; state: AppState };

const inRange = (p: number, from: number, to: number) => p >= from && p <= to;

/**
 * サーバーから届いた提案を、送信した本文と突き合わせる。
 * text.slice(start, end) が original と一致しない提案は位置特定不可に降格する。
 */
export function verifySuggestions(
  text: string,
  suggestions: readonly LocatedSuggestion[],
): { valid: LocatedSuggestion[]; mismatched: UnlocatedSuggestion[] } {
  const valid: LocatedSuggestion[] = [];
  const mismatched: UnlocatedSuggestion[] = [];
  for (const s of suggestions) {
    if (s.start >= 0 && s.end <= text.length && s.start < s.end && text.slice(s.start, s.end) === s.original) {
      valid.push(s);
    } else {
      const { start: _s, end: _e, ...rest } = s;
      mismatched.push({ ...rest, why: "client_mismatch" });
    }
  }
  return { valid, mismatched };
}

function setChunk(chunks: ChunkState[], from: number, to: number, patch: Partial<ChunkState>): ChunkState[] {
  const idx = chunks.findIndex((c) => c.fromParagraph === from && c.toParagraph === to);
  if (idx < 0) return [...chunks, { fromParagraph: from, toParagraph: to, status: "queued", ...patch }];
  return chunks.map((c, i) => (i === idx ? { ...c, ...patch } : c));
}

function applyEvent(state: AppState, ev: ProofreadEvent, startedAt?: string): AppState {
  switch (ev.type) {
    case "meta": {
      let chunks = state.chunks;
      for (const c of ev.chunks) chunks = setChunk(chunks, c.fromParagraph, c.toParagraph, { status: "queued", message: undefined });
      return {
        ...state,
        chunks,
        meta: {
          workId: ev.workId,
          workTitle: ev.workTitle,
          settingsUpdatedAt: ev.settingsUpdatedAt,
          model: ev.model,
          effort: ev.effort,
          provider: ev.provider,
          startedAt: startedAt ?? state.meta?.startedAt ?? new Date().toISOString(),
        },
      };
    }
    case "chunk_start":
      return { ...state, chunks: setChunk(state.chunks, ev.fromParagraph, ev.toParagraph, { status: "running" }) };
    case "chunk_result": {
      const { valid, mismatched } = verifySuggestions(state.text, ev.suggestions);
      // 再試行時は同じ範囲の古い結果を置き換える
      const keep = state.suggestions.filter((s) => !inRange(s.paragraphId, ev.fromParagraph, ev.toParagraph));
      const keepUnlocated = state.unlocated.filter((s) => !inRange(s.paragraphId, ev.fromParagraph, ev.toParagraph));
      return {
        ...state,
        suggestions: [...keep, ...valid].sort((a, b) => a.start - b.start),
        unlocated: [...keepUnlocated, ...ev.unlocated, ...mismatched],
        dropped: {
          markup: state.dropped.markup + ev.dropped.markup,
          protectedTerm: state.dropped.protectedTerm + ev.dropped.protectedTerm,
          duplicate: state.dropped.duplicate + ev.dropped.duplicate,
        },
        chunks: setChunk(state.chunks, ev.fromParagraph, ev.toParagraph, { status: "done", message: undefined }),
      };
    }
    case "chunk_error":
      return {
        ...state,
        chunks: setChunk(state.chunks, ev.fromParagraph, ev.toParagraph, {
          status: "error",
          message: ev.message,
          retryable: ev.retryable,
        }),
      };
    case "done":
      return { ...state, running: false };
  }
}

export function reducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case "set_draft":
      return { ...state, draft: action.draft };
    case "start_review":
      return {
        ...initialState,
        draft: action.text,
        phase: "review",
        text: action.text,
        running: true,
      };
    case "start_retry":
      return {
        ...state,
        running: true,
        fatalError: null,
        chunks: setChunk(state.chunks, action.fromParagraph, action.toParagraph, { status: "queued", message: undefined }),
      };
    case "event":
      return applyEvent(state, action.event, action.startedAt);
    case "stream_end": {
      // ストリームが途中で切れた場合、未完了のチャンクを中断扱いにする
      const chunks = state.chunks.map((c) =>
        c.status === "queued" || c.status === "running"
          ? { ...c, status: "error" as const, message: action.error ?? "中断されました", retryable: true }
          : c,
      );
      return { ...state, running: false, chunks, fatalError: action.error ?? state.fatalError };
    }
    case "decide": {
      const decisions = { ...state.decisions };
      const conflicts = action.decision === "accepted" ? buildConflictMap(state.suggestions) : null;
      for (const id of action.ids) {
        // 重なる提案は相互排他: 採用したら相手は却下
        if (conflicts && decisions[id] !== "accepted") {
          const rivals = conflicts.get(id) ?? [];
          if (rivals.some((r) => decisions[r] === "accepted" && action.ids.includes(r))) continue; // 一括採用で先に採用済みの相手がいる
          for (const r of rivals) decisions[r] = "rejected";
        }
        decisions[id] = action.decision;
      }
      return { ...state, decisions };
    }
    case "ack_notice": {
      const ackedNotices = { ...state.ackedNotices };
      if (action.acked) ackedNotices[action.id] = true;
      else delete ackedNotices[action.id];
      return { ...state, ackedNotices };
    }
    case "back_to_input":
      return { ...initialState, draft: state.text || state.draft };
    case "restore":
      return action.state;
  }
}

export function decisionOf(state: Pick<AppState, "decisions">, id: string): Decision {
  return state.decisions[id] ?? "pending";
}

// ---- localStorage（このブラウザだけの作業状態の保存。失敗しても動作は継続） ----

const STORAGE_KEY = "proofreading-app:v1";

export function loadStoredState(): AppState | null {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppState;
    if (typeof parsed.text !== "string" || !Array.isArray(parsed.suggestions)) return null;
    const restored = { ...initialState, ...parsed };
    // 再読み込み時点で実行中だったチャンクは中断扱い
    return restored.running ? reducer(restored, { type: "stream_end", error: "ページの再読み込みにより中断されました" }) : restored;
  } catch {
    return null;
  }
}

export function storeState(state: AppState): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 容量超過やプライベートモードでは保存しない
  }
}
