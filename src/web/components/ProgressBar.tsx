import type { ChunkState } from "../state";

interface Props {
  chunks: ChunkState[];
  running: boolean;
  dropped: { markup: number; protectedTerm: number; duplicate: number };
  fatalError: string | null;
  onRetry: (chunk: ChunkState) => void;
  onCancel: () => void;
}

export function ProgressBar({ chunks, running, dropped, fatalError, onRetry, onCancel }: Props) {
  const done = chunks.filter((c) => c.status === "done").length;
  const errors = chunks.filter((c) => c.status === "error");
  const total = chunks.length;
  const pct = total === 0 ? 0 : Math.round(((done + errors.length) / total) * 100);
  const droppedTotal = dropped.markup + dropped.protectedTerm;

  return (
    <div className="side-section">
      <div className="actions" style={{ marginTop: 0, alignItems: "center" }}>
        <span>
          {running ? "校正中…" : errors.length ? "一部失敗" : total ? "校正完了" : "待機中"} {done}/{total} チャンク
        </span>
        {running && (
          <button className="small" onClick={onCancel}>
            中止
          </button>
        )}
      </div>
      <div className="progress">
        <div style={{ width: `${pct}%` }} />
      </div>
      {droppedTotal > 0 && (
        <div className="muted" style={{ fontSize: 12 }}>
          自動で除外した提案: 記法の記号に関わるもの {dropped.markup}件、登録語を書き換えるもの {dropped.protectedTerm}件
        </div>
      )}
      {fatalError && <div className="chunk-error">{fatalError}</div>}
      {errors.map((c) => (
        <div key={`${c.fromParagraph}-${c.toParagraph}`} className="chunk-error">
          <span style={{ flex: 1 }}>
            段落{c.fromParagraph}〜{c.toParagraph}: {c.message}
          </span>
          <button className="small" disabled={running} onClick={() => onRetry(c)}>
            再試行
          </button>
        </div>
      ))}
    </div>
  );
}
