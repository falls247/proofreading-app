import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { applyDecisions } from "../shared/apply";
import { analyzeMarkup } from "../shared/hameln";
import type { Category, RuntimeConfig, Settings, SettingsResponse } from "../shared/schema";
import { fetchConfig, fetchSettings, saveSettings, streamProofread } from "./api";
import { DiffView, type Selection } from "./components/DiffView";
import { InputPane } from "./components/InputPane";
import { ProgressBar } from "./components/ProgressBar";
import { SettingsDialog } from "./components/SettingsDialog";
import { SuggestionList, type StatusFilter } from "./components/SuggestionList";
import { WorkSelector } from "./components/WorkSelector";
import { formatProvider, reviewToolbarRuntimeLabel } from "./runtimeInfo";
import { initialState, loadStoredState, reducer, storeState, type ChunkState, type Decision } from "./state";

function timestamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

function formatDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime()) || d.getTime() === 0) return "既定";
  return d.toLocaleString("ja-JP", { dateStyle: "short", timeStyle: "short" });
}

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));

export function App() {
  const [state, dispatch] = useReducer(reducer, undefined, () => loadStoredState() ?? initialState);
  const [settingsData, setSettingsData] = useState<SettingsResponse | null>(null);
  const [runtimeConfig, setRuntimeConfig] = useState<RuntimeConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [hidden, setHidden] = useState<Set<Category>>(() => new Set());
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [message, setMessage] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // サーバーは起動時にアカウント確認を行うため、開いた直後は数秒待って再試行する
  useEffect(() => {
    let cancelled = false;
    (async () => {
      let loadedConfig = false;
      for (let attempt = 0; ; attempt++) {
        const [settingsResult, configResult] = await Promise.allSettled([
          fetchSettings(),
          loadedConfig ? Promise.resolve(null) : fetchConfig(),
        ]);
        if (cancelled) return;
        if (configResult.status === "fulfilled" && configResult.value) {
          loadedConfig = true;
          setRuntimeConfig(configResult.value);
        }
        if (settingsResult.status === "fulfilled") {
          setSettingsData(settingsResult.value);
          setLoadError(null);
          return;
        }
        if (attempt >= 14) {
          const reason = settingsResult.reason instanceof Error ? settingsResult.reason.message : String(settingsResult.reason);
          setLoadError(`${reason}。サーバーが起動しているか確認してください（npm run dev）。`);
          return;
        }
        if (attempt >= 2) setLoadError("サーバーの起動を待っています…");
        await new Promise((r) => setTimeout(r, 1000));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 作業状態の保存: 変更後に少し待って保存し、ページを離れる時は即座に保存する
  const latestState = useRef(state);
  useEffect(() => {
    latestState.current = state;
    const t = setTimeout(() => storeState(state), 300);
    return () => clearTimeout(t);
  }, [state]);
  useEffect(() => {
    const flush = () => storeState(latestState.current);
    const onVisibility = () => document.visibilityState === "hidden" && flush();
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 2500);
    return () => clearTimeout(t);
  }, [message]);

  const settings = settingsData?.settings ?? null;
  const activeWorkId = settings?.activeWorkId ?? null;

  const run = useCallback(async (text: string, workId: string | null, range?: { fromParagraph: number; toParagraph: number }) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const startedAt = new Date().toISOString();
    try {
      await streamProofread({ text, workId, range }, (event) => dispatch({ type: "event", event, startedAt }), controller.signal);
      dispatch({ type: "stream_end" });
    } catch (e) {
      dispatch({ type: "stream_end", error: controller.signal.aborted ? "中止しました" : (e as Error).message });
    }
  }, []);

  const start = () => {
    const text = state.draft;
    setSelected(null);
    dispatch({ type: "start_review", text });
    void run(text, activeWorkId);
  };

  const retry = (chunk: ChunkState) => {
    dispatch({ type: "start_retry", fromParagraph: chunk.fromParagraph, toParagraph: chunk.toParagraph });
    // 再試行は最初の校正と同じ作品プロファイルで行う
    void run(state.text, state.meta?.workId ?? activeWorkId, { fromParagraph: chunk.fromParagraph, toParagraph: chunk.toParagraph });
  };

  const decide = useCallback((ids: string[], decision: Decision) => dispatch({ type: "decide", ids, decision }), []);
  const ackNotice = useCallback((id: string, acked = true) => {
    dispatch({ type: "ack_notice", id, acked });
    if (acked) setSelected((s) => (s?.kind === "notice" && s.id === id ? null : s));
  }, []);
  const select = useCallback((sel: Selection | null) => setSelected(sel), []);

  const analysis = useMemo(
    () => (settings ? analyzeMarkup(state.text, settings.markup) : { tokens: [], notices: [] }),
    [state.text, settings],
  );
  const openNotices = useMemo(
    () => analysis.notices.filter((n) => !state.ackedNotices[n.id]),
    [analysis.notices, state.ackedNotices],
  );
  // 非表示カテゴリでも採用済みの提案は本文に出す（表示とコピー/保存の内容を一致させるため）
  const visibleSuggestions = useMemo(
    () => state.suggestions.filter((s) => !hidden.has(s.category) || state.decisions[s.id] === "accepted"),
    [state.suggestions, hidden, state.decisions],
  );
  const finalText = useMemo(() => {
    const accepted = new Set(Object.keys(state.decisions).filter((id) => state.decisions[id] === "accepted"));
    try {
      return applyDecisions(state.text, state.suggestions, accepted);
    } catch (e) {
      return null;
    }
  }, [state.text, state.suggestions, state.decisions]);

  // キーボード操作: j/k 移動、a 採用、r 却下、u 未判断、Esc 閉じる
  useEffect(() => {
    if (state.phase !== "review" || showSettings) return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape") return setSelected(null);
      const list = visibleSuggestions;
      const idx = selected?.kind === "suggestion" ? list.findIndex((s) => s.id === selected.id) : -1;
      if (e.key === "j" || e.key === "k") {
        if (list.length === 0) return;
        const next = e.key === "j" ? (idx + 1) % list.length : (idx <= 0 ? list.length : idx) - 1;
        setSelected({ kind: "suggestion", id: list[next]!.id, scroll: true });
        e.preventDefault();
        return;
      }
      if (selected?.kind !== "suggestion") return;
      const map: Record<string, Decision> = { a: "accepted", r: "rejected", u: "pending" };
      const decision = map[e.key];
      if (decision) {
        decide([selected.id], decision);
        e.preventDefault();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.phase, showSettings, visibleSuggestions, selected, decide]);

  async function changeWork(workId: string | null) {
    if (!settingsData) return;
    const result = await saveSettings({ ...settingsData.settings, activeWorkId: workId });
    if (result.ok) setSettingsData({ ...settingsData, settings: result.settings });
    else setMessage(result.errors.join(" / "));
  }

  function onSettingsSaved(saved: Settings) {
    if (settingsData) setSettingsData({ ...settingsData, settings: saved });
    setShowSettings(false);
    setMessage("設定を保存しました。次の校正から反映されます");
  }

  async function copyResult() {
    if (finalText === null) return;
    try {
      await navigator.clipboard.writeText(finalText);
      setMessage("最終テキストをコピーしました");
    } catch {
      setMessage("コピーできませんでした（ブラウザの権限を確認してください）");
    }
  }

  function downloadResult() {
    if (finalText === null) return;
    const url = URL.createObjectURL(new Blob([finalText], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `校正済み_${timestamp()}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function backToInput() {
    const decided = Object.values(state.decisions).some((d) => d !== "pending");
    if (decided && !confirm("採用/却下の判断は破棄されます（最終テキストが必要なら先にコピーしてください）。入力画面に戻りますか？")) return;
    abortRef.current?.abort();
    setSelected(null);
    dispatch({ type: "back_to_input" });
  }

  function rerunAll() {
    if (!confirm("本文全体を再校正します（現在の提案と判断は破棄されます）。よろしいですか？")) return;
    setSelected(null);
    dispatch({ type: "start_review", text: state.text });
    void run(state.text, activeWorkId);
  }

  const accepted = Object.values(state.decisions).filter((d) => d === "accepted").length;
  const reviewRuntimeLabel = state.meta ? reviewToolbarRuntimeLabel(state.meta, runtimeConfig) : null;

  return (
    <div className="app">
      <header className="header">
        <div className="header-title">
          <h1>小説校正ツール</h1>
          {runtimeConfig && (
            <div
              className="runtime-badge"
              aria-label="使用中のモデル設定"
              title={`プロバイダー: ${formatProvider(runtimeConfig.provider)} / モデル: ${runtimeConfig.model} / effort: ${runtimeConfig.effort}`}
            >
              <span>{formatProvider(runtimeConfig.provider)}</span>
              <span className="runtime-sep" aria-hidden="true">/</span>
              <span className="runtime-model">{runtimeConfig.model}</span>
              <span className="runtime-sep" aria-hidden="true">/</span>
              <span>effort: {runtimeConfig.effort}</span>
            </div>
          )}
        </div>
        {settings && <WorkSelector works={settings.works} value={activeWorkId} disabled={state.running} onChange={(id) => void changeWork(id)} />}
        <button disabled={!settingsData || state.running} onClick={() => setShowSettings(true)}>
          設定
        </button>
      </header>
      {loadError && <div className="banner">{loadError}</div>}
      {message && <div className="banner" style={{ background: "var(--ins-bg)", color: "var(--ins-text)" }}>{message}</div>}

      <main className="main">
        {state.phase === "input" ? (
          <InputPane
            draft={state.draft}
            maxChars={settingsData?.limits.maxChars ?? 30000}
            markup={settings?.markup ?? null}
            workId={activeWorkId}
            settingsRevision={settings?.updatedAt ?? ""}
            disabled={!settingsData}
            onDraft={(draft) => dispatch({ type: "set_draft", draft })}
            onStart={start}
          />
        ) : (
          <div className="review">
            <div className="review-left">
              <div className="review-toolbar">
                <button onClick={backToInput}>← 入力に戻る</button>
                <button disabled={state.running} onClick={rerunAll}>
                  全体を再校正
                </button>
                <button className="primary" disabled={finalText === null} onClick={() => void copyResult()}>
                  最終テキストをコピー
                </button>
                <button disabled={finalText === null} onClick={downloadResult}>
                  .txtで保存
                </button>
                <span className="muted">採用 {accepted}件を反映</span>
                {state.meta && (
                  <span className="meta muted">
                    作品: {state.meta.workTitle ?? "なし"} ／ 設定: {formatDate(state.meta.settingsUpdatedAt)}
                    {reviewRuntimeLabel ? ` ／ ${reviewRuntimeLabel}` : ""}
                  </span>
                )}
              </div>
              <div
                className="diff-scroll"
                onClick={(e) => {
                  const t = e.target as HTMLElement;
                  if (t === e.currentTarget || t.classList.contains("diff-view")) setSelected(null);
                }}
              >
                <DiffView
                  text={state.text}
                  suggestions={visibleSuggestions}
                  decisions={state.decisions}
                  notices={openNotices}
                  tokens={analysis.tokens}
                  selected={selected}
                  onSelect={select}
                  onDecide={decide}
                  onAckNotice={ackNotice}
                />
              </div>
            </div>
            <div className="side">
              <ProgressBar
                chunks={state.chunks}
                running={state.running}
                dropped={state.dropped}
                fatalError={state.fatalError}
                onRetry={retry}
                onCancel={() => abortRef.current?.abort()}
              />
              <SuggestionList
                suggestions={state.suggestions}
                unlocated={state.unlocated}
                notices={analysis.notices}
                ackedNotices={state.ackedNotices}
                decisions={state.decisions}
                hiddenCategories={hidden}
                statusFilter={statusFilter}
                selected={selected}
                onToggleCategory={(c) =>
                  setHidden((h) => {
                    const next = new Set(h);
                    if (next.has(c)) next.delete(c);
                    else next.add(c);
                    return next;
                  })
                }
                onStatusFilter={setStatusFilter}
                onSelect={select}
                onDecide={decide}
                onAckNotice={ackNotice}
              />
            </div>
          </div>
        )}
      </main>

      {showSettings && settingsData && (
        <SettingsDialog data={settingsData} onClose={() => setShowSettings(false)} onSaved={onSettingsSaved} />
      )}
    </div>
  );
}
