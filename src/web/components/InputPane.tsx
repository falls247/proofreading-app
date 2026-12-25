import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CONTINUATION_LIMITS, draftOffset, insertContinuation, isInsertionBoundary, prepareContinuation, textareaOffset, wrapRuby,
  type ContinuationMode, type ContinuationRequest,
} from "../../shared/continuation";
import { analyzeMarkup } from "../../shared/hameln";
import type { MarkupSettings } from "../../shared/schema";
import { generateContinuations } from "../api";
import { loadContinuationPrefs, saveContinuationPrefs } from "../continuationPrefs";

interface Props {
  draft: string;
  maxChars: number;
  markup: MarkupSettings | null;
  workId: string | null;
  settingsRevision: string;
  disabled: boolean;
  onDraft: (draft: string) => void;
  onStart: () => void;
}

type Generation = { request: ContinuationRequest; settingsRevision: string } & (
  | { status: "running" }
  | { status: "ready"; candidates: string[] }
  | { status: "error"; message: string }
);

export function InputPane({ draft, maxChars, markup, workId, settingsRevision, disabled, onDraft, onStart }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const caretAfterInsert = useRef<{ position: number; scrollTop: number } | null>(null);
  const [initialPrefs] = useState(loadContinuationPrefs);
  const [mode, setMode] = useState<ContinuationMode>(initialPrefs.mode);
  const [targetChars, setTargetChars] = useState(String(initialPrefs.targetChars));
  const [instruction, setInstruction] = useState("");
  const [generation, setGeneration] = useState<Generation | null>(null);
  const [feedback, setFeedback] = useState("");
  const deferred = useDeferredValue(draft);
  const notices = useMemo(() => (markup ? analyzeMarkup(deferred, markup).notices : []), [deferred, markup]);
  const errors = notices.filter((n) => n.level === "error").length;
  const warnings = notices.filter((n) => n.level === "warning").length;
  const length = draft.length;
  const over = length > maxChars;
  const actionDisabled = disabled || !draft.trim() || over;
  const requestedChars = Number(targetChars);
  const validLength = Number.isInteger(requestedChars) &&
    requestedChars >= CONTINUATION_LIMITS.minChars && requestedChars <= CONTINUATION_LIMITS.maxChars;
  const current = generation?.request.text === draft &&
    generation.request.workId === workId && generation.settingsRevision === settingsRevision ? generation : null;
  const running = current?.status === "running";

  useEffect(() => () => controllerRef.current?.abort(), []);

  useEffect(() => {
    if (generation && !current) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      setGeneration(null);
    }
  }, [generation, current]);

  // 本文欄に触れる前のカーソルは先頭にあるため、本文末尾に置いてからカーソル位置モードで使う
  useLayoutEffect(() => {
    const editor = editorRef.current;
    editor?.setSelectionRange(editor.value.length, editor.value.length);
  }, []);

  // 採用直後は表示位置を戻してから選択し、focus で必要な分だけカーソルが見える位置へ動かす。
  // Chrome の setSelectionRange はスクロールせず、focus は保持中の選択位置（値の更新直後は末尾）へ動かすため、この順で呼ぶ。
  useLayoutEffect(() => {
    const caret = caretAfterInsert.current;
    const editor = editorRef.current;
    if (caret === null || !editor) return;
    caretAfterInsert.current = null;
    editor.blur();
    editor.scrollTop = caret.scrollTop;
    editor.setSelectionRange(caret.position, caret.position);
    editor.focus();
  }, [draft]);

  function discardGeneration() {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setGeneration(null);
  }

  function changeDraft(text: string) {
    discardGeneration();
    setFeedback("");
    onDraft(text);
  }

  async function loadFile(file: File) {
    const content = await file.text();
    changeDraft(content.replace(/^﻿/, ""));
  }

  async function generate(request: ContinuationRequest) {
    if (actionDisabled || running) return;
    saveContinuationPrefs({ mode: request.mode, targetChars: request.targetChars });
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const snapshot = { request, settingsRevision };
    setFeedback("");
    setGeneration({ ...snapshot, status: "running" });
    try {
      const candidates = await generateContinuations(request, controller.signal);
      if (!controller.signal.aborted) setGeneration({ ...snapshot, status: "ready", candidates });
    } catch (error) {
      if (!controller.signal.aborted) setGeneration({ ...snapshot, status: "error", message: (error as Error).message });
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  function generateAtSelection() {
    if (!validLength) return;
    const fields = { text: draft, workId, targetChars: requestedChars, instruction };
    if (mode === "end") {
      void generate({ ...fields, mode: "end" });
      return;
    }
    const editor = editorRef.current;
    if (!editor) return;
    const cursor = draftOffset(draft, editor.selectionStart);
    if (!isInsertionBoundary(draft, cursor)) {
      setFeedback("本文中の挿入位置を選び直してください");
      return;
    }
    void generate({ ...fields, mode: "cursor", cursor });
  }

  function accept(candidate: string) {
    if (current?.status !== "ready") return;
    const request = current.request;
    const offset = request.mode === "cursor" ? request.cursor : draft.length;
    const inserted = prepareContinuation(draft, offset, candidate);
    const text = insertContinuation(draft, offset, inserted);
    caretAfterInsert.current = {
      position: textareaOffset(text, offset + inserted.length),
      scrollTop: editorRef.current?.scrollTop ?? 0,
    };
    changeDraft(text);
    setFeedback("選んだ案を本文に挿入しました");
  }

  return (
    <div className="input-pane">
      <div className="input-toolbar">
        <button disabled={running} onClick={() => fileRef.current?.click()}>テキストファイルを開く</button>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,text/plain"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void loadFile(f);
            e.target.value = "";
          }}
        />
        <span className={over ? "count-over" : "muted"}>
          {length.toLocaleString()} / {maxChars.toLocaleString()} 字
        </span>
        {draft && (
          <span className="muted">
            記法チェック: <span className={errors ? "level-error" : ""}>エラー {errors}</span> ／{" "}
            <span className={warnings ? "level-warning" : ""}>警告 {warnings}</span>（詳細は校正画面に表示）
          </span>
        )}
        <span className="spacer" />
        <button className="primary" disabled={actionDisabled || running} onClick={onStart}>
          校正を開始
        </button>
      </div>
      <textarea
        ref={editorRef}
        aria-label="小説本文"
        value={draft}
        readOnly={running}
        placeholder="小説の本文を貼り付けてください（ハーメルン記法のまま貼り付けられます）"
        onKeyDown={(event) => {
          if (!event.ctrlKey || event.altKey || event.metaKey || event.shiftKey || event.key.toLowerCase() !== "r" || event.nativeEvent.isComposing || running) return;
          const editor = event.currentTarget;
          if (editor.selectionStart === editor.selectionEnd) return;
          event.preventDefault();
          const { text, position } = wrapRuby(draft, editor.selectionStart, editor.selectionEnd);
          caretAfterInsert.current = { position, scrollTop: editor.scrollTop };
          changeDraft(text);
        }}
        onChange={(e) => changeDraft(e.target.value)}
        spellCheck={false}
      />
      <details className="continuation">
        <summary>続きの提案</summary>
        <div className="continuation-controls">
          <label>
            生成位置
            <select disabled={running} value={mode} onChange={(event) => setMode(event.target.value === "cursor" ? "cursor" : "end")}>
              <option value="end">本文末尾</option>
              <option value="cursor">カーソル位置</option>
            </select>
          </label>
          <label>
            1案あたりの目安（字）
            <input type="number" min={CONTINUATION_LIMITS.minChars} max={CONTINUATION_LIMITS.maxChars}
              step={1} value={targetChars} disabled={running} aria-invalid={!validLength}
              aria-describedby={validLength ? undefined : "continuation-length-error"}
              onChange={(event) => setTargetChars(event.target.value)} />
          </label>
          <label className="continuation-instruction">
            展開の指示（任意）
            <input type="text" placeholder="例「ここで視点を変えない」" maxLength={CONTINUATION_LIMITS.instructionChars}
              value={instruction} disabled={running} onChange={(event) => setInstruction(event.target.value)} />
          </label>
          {running ? (
            <button onClick={() => { discardGeneration(); setFeedback("生成を中止しました"); }}>中止</button>
          ) : (
            <button className="primary" disabled={actionDisabled || !validLength} onClick={generateAtSelection}>
              候補を生成
            </button>
          )}
        </div>
        {mode === "cursor" && <p className="muted">本文欄で挿入位置を選ぶと、その前後をつなぐ案を生成します。</p>}
        {!validLength && <p className="level-error" id="continuation-length-error">
          {CONTINUATION_LIMITS.minChars.toLocaleString()}〜{CONTINUATION_LIMITS.maxChars.toLocaleString()}の整数を入力してください。
        </p>}
        <div role="status" className="muted">{running ? "候補を生成しています…" : feedback}</div>
        {current?.status === "error" && <p role="alert" className="level-error">{current.message}</p>}
        {current?.status === "ready" && (
          <div className="continuation-candidates">
            {current.candidates.map((candidate, index) => (
              <article className="continuation-candidate" key={index}>
                <header>
                  <h2 id={`continuation-candidate-${index}`}>案{index + 1}</h2>
                  <span className="muted">{Array.from(candidate.replace(/\r\n/g, "\n")).length.toLocaleString()}字</span>
                </header>
                <div className="continuation-preview" tabIndex={0} aria-labelledby={`continuation-candidate-${index}`}>{candidate}</div>
                <button onClick={() => accept(candidate)}>案{index + 1}を採用</button>
              </article>
            ))}
          </div>
        )}
        {current && !running && (
          <div className="continuation-actions">
            <button disabled={actionDisabled} onClick={() => void generate(current.request)}>同じ条件で再生成</button>
            {current.status === "ready" && <button onClick={discardGeneration}>候補を破棄</button>}
          </div>
        )}
      </details>
    </div>
  );
}
