import { useDeferredValue, useMemo, useRef } from "react";
import { analyzeMarkup } from "../../shared/hameln";
import type { MarkupSettings } from "../../shared/schema";

interface Props {
  draft: string;
  maxChars: number;
  markup: MarkupSettings | null;
  disabled: boolean;
  onDraft: (draft: string) => void;
  onStart: () => void;
}

export function InputPane({ draft, maxChars, markup, disabled, onDraft, onStart }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(draft);
  const notices = useMemo(() => (markup ? analyzeMarkup(deferred, markup).notices : []), [deferred, markup]);
  const errors = notices.filter((n) => n.level === "error").length;
  const warnings = notices.filter((n) => n.level === "warning").length;
  const length = draft.length;
  const over = length > maxChars;

  async function loadFile(file: File) {
    const content = await file.text();
    onDraft(content.replace(/^﻿/, ""));
  }

  return (
    <div className="input-pane">
      <div className="input-toolbar">
        <button onClick={() => fileRef.current?.click()}>テキストファイルを開く</button>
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
        <button className="primary" disabled={disabled || !draft.trim() || over} onClick={onStart}>
          校正を開始
        </button>
      </div>
      <textarea
        value={draft}
        placeholder="ここに校正したい本文を貼り付けてください（ハーメルン記法のまま貼り付けられます）"
        onChange={(e) => onDraft(e.target.value)}
        spellCheck={false}
      />
    </div>
  );
}
