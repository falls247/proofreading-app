import { diffChars } from "diff";
import { memo, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { buildClusters, type Cluster } from "../../shared/apply";
import type { ProtectedToken } from "../../shared/hameln";
import { CATEGORY_LABELS, type LocatedSuggestion, type Notice } from "../../shared/schema";
import type { Decision } from "../state";

export type Selection = { kind: "suggestion" | "notice"; id: string; scroll?: boolean };

interface Props {
  text: string;
  /** 表示対象（カテゴリフィルタ適用後）の提案 */
  suggestions: LocatedSuggestion[];
  decisions: Record<string, Decision>;
  /** 未確認の記法通知 */
  notices: Notice[];
  tokens: ProtectedToken[];
  selected: Selection | null;
  onSelect: (sel: Selection | null) => void;
  onDecide: (ids: string[], decision: Decision) => void;
  onAckNotice: (id: string) => void;
}

const decisionOf = (decisions: Record<string, Decision>, id: string): Decision => decisions[id] ?? "pending";

/** 原文→置換を文字単位で差分表示する */
export function ChangeDiff({ original, replacement }: { original: string; replacement: string }) {
  const parts = diffChars(original, replacement);
  return (
    <>
      {parts.map((p, i) =>
        p.removed ? <del key={i}>{p.value}</del> : p.added ? <ins key={i}>{p.value}</ins> : <span key={i}>{p.value}</span>,
      )}
    </>
  );
}

function renderCluster(
  cluster: Cluster,
  byId: Map<string, LocatedSuggestion>,
  text: string,
  decisions: Record<string, Decision>,
  selectedId: string | null,
  noticeClass: string,
  onClick: (id: string) => void,
): ReactNode {
  const items = cluster.ids.map((id) => byId.get(id)!);
  const first = items[0]!;
  const selected = cluster.ids.includes(selectedId ?? "") ? " selected" : "";
  const accepted = items.find((s) => decisionOf(decisions, s.id) === "accepted");
  const common = { "data-sid": first.id, onClick: () => onClick(accepted?.id ?? first.id) };

  if (items.length === 1) {
    const d = decisionOf(decisions, first.id);
    const cls = `sg cat-${first.category} ${d}${selected}${noticeClass}`;
    const title = `${CATEGORY_LABELS[first.category]}: ${first.reason}`;
    if (d === "accepted") {
      return (
        <span key={first.id} className={cls} title={title} {...common}>
          {first.replacement ? <ins>{first.replacement}</ins> : <span className="deleted-marker">▿</span>}
        </span>
      );
    }
    if (d === "rejected") {
      return (
        <span key={first.id} className={cls} title={title} {...common}>
          {first.original}
        </span>
      );
    }
    return (
      <span key={first.id} className={cls} title={title} {...common}>
        <ChangeDiff original={first.original} replacement={first.replacement} />
      </span>
    );
  }

  // 範囲が重なる複数の提案（相互排他）
  const shown = accepted
    ? text.slice(cluster.start, accepted.start) + accepted.replacement + text.slice(accepted.end, cluster.end)
    : text.slice(cluster.start, cluster.end);
  const cat = (accepted ?? first).category;
  return (
    <span key={first.id} className={`sg multi cat-${cat}${accepted ? " accepted" : ""}${selected}${noticeClass}`} {...common}>
      {shown}
      <span className="badge-count">×{items.length}</span>
    </span>
  );
}

export const DiffView = memo(function DiffView(props: Props) {
  const { text, suggestions, decisions, notices, tokens, selected } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number } | null>(null);

  const clusters = useMemo(() => buildClusters(suggestions), [suggestions]);
  const byId = useMemo(() => new Map(suggestions.map((s) => [s.id, s])), [suggestions]);
  const selectedSuggestionId = selected?.kind === "suggestion" ? selected.id : null;
  const selectedNoticeId = selected?.kind === "notice" ? selected.id : null;

  const nodes = useMemo(() => {
    const points = new Set<number>([0, text.length]);
    for (const c of clusters) points.add(c.start).add(c.end);
    for (const n of notices) points.add(n.start).add(n.end);
    for (const t of tokens) points.add(t.start).add(t.end);
    const sorted = [...points].filter((p) => p >= 0 && p <= text.length).sort((a, b) => a - b);

    const out: ReactNode[] = [];
    let ci = 0;
    let ti = 0;
    let skipUntil = -1;
    const noticesIn = (a: number, b: number) => notices.filter((n) => n.start < b && a < n.end);
    const noticeClassOf = (list: Notice[]) => {
      if (list.length === 0) return "";
      const level = list.some((n) => n.level === "error") ? "error" : list.some((n) => n.level === "warning") ? "warning" : "info";
      return ` notice notice-${level}`;
    };

    for (let i = 0; i < sorted.length - 1; i++) {
      const a = sorted[i]!;
      const b = sorted[i + 1]!;
      if (a < skipUntil) continue;
      while (ci < clusters.length && clusters[ci]!.end <= a) ci++;
      const cluster = clusters[ci];
      if (cluster && cluster.start === a) {
        out.push(
          renderCluster(cluster, byId, text, decisions, selectedSuggestionId, noticeClassOf(noticesIn(cluster.start, cluster.end)), (id) =>
            props.onSelect({ kind: "suggestion", id }),
          ),
        );
        skipUntil = cluster.end;
        continue;
      }
      while (ti < tokens.length && tokens[ti]!.end <= a) ti++;
      const isToken = tokens[ti] !== undefined && tokens[ti]!.start <= a && b <= tokens[ti]!.end;
      const covering = noticesIn(a, b);
      const segment = text.slice(a, b);
      if (!isToken && covering.length === 0) {
        out.push(segment);
        continue;
      }
      const noticeId = covering[0]?.id;
      const isSelected = noticeId !== undefined && covering.some((n) => n.id === selectedNoticeId);
      out.push(
        <span
          key={`seg-${a}`}
          className={`${isToken ? "mk-token" : ""}${noticeClassOf(covering)}${isSelected ? " sg selected" : ""}`}
          data-nid={noticeId}
          onClick={noticeId ? () => props.onSelect({ kind: "notice", id: noticeId }) : undefined}
          title={covering.map((n) => n.message).join("\n") || undefined}
        >
          {segment}
        </span>,
      );
    }
    return out;
    // props.onSelect は App 側で安定化している
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, clusters, byId, notices, tokens, decisions, selectedSuggestionId, selectedNoticeId]);

  // 選択箇所へのスクロールとポップオーバー位置の計算
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container || !selected) {
      setPopoverPos(null);
      return;
    }
    const cluster = selected.kind === "suggestion" ? clusters.find((c) => c.ids.includes(selected.id)) : undefined;
    const selector =
      selected.kind === "suggestion" ? `[data-sid="${cluster?.ids[0] ?? selected.id}"]` : `[data-nid="${selected.id}"]`;
    const el = container.querySelector<HTMLElement>(selector);
    if (!el) {
      setPopoverPos(null);
      return;
    }
    if (selected.scroll) el.scrollIntoView({ block: "center", behavior: "smooth" });
    const maxLeft = Math.max(0, container.clientWidth - 370);
    setPopoverPos({ top: el.offsetTop + el.offsetHeight + 4, left: Math.min(Math.max(0, el.offsetLeft - 20), maxLeft) });
  }, [selected, clusters, nodes]);

  let popover: ReactNode = null;
  if (selected && popoverPos) {
    if (selected.kind === "suggestion") {
      const cluster = clusters.find((c) => c.ids.includes(selected.id));
      const items = cluster ? cluster.ids.map((id) => byId.get(id)!) : [];
      popover = (
        <div className="popover" style={popoverPos} onClick={(e) => e.stopPropagation()}>
          {items.length > 1 && <div className="muted">重なる提案が{items.length}件あります（採用できるのは1件）</div>}
          {items.map((s) => {
            const d = decisionOf(decisions, s.id);
            return (
              <div key={s.id} className="popover-item">
                <div className="row">
                  <span className={`cat-badge cat-${s.category}`}>{CATEGORY_LABELS[s.category]}</span>{" "}
                  <span className="muted">{s.severity === "error" ? "誤り" : "提案"}</span>{" "}
                  <span className={`status-${d}`}>{d === "accepted" ? "採用済み" : d === "rejected" ? "却下済み" : ""}</span>
                </div>
                <div className="change">
                  <ChangeDiff original={s.original} replacement={s.replacement} />
                </div>
                <div>{s.reason}</div>
                <div className="actions">
                  <button className="primary small" disabled={d === "accepted"} onClick={() => props.onDecide([s.id], "accepted")}>
                    採用 (a)
                  </button>
                  <button className="small" disabled={d === "rejected"} onClick={() => props.onDecide([s.id], "rejected")}>
                    却下 (r)
                  </button>
                  <button className="small" disabled={d === "pending"} onClick={() => props.onDecide([s.id], "pending")}>
                    未判断に戻す (u)
                  </button>
                  <button className="small" onClick={() => props.onSelect(null)}>
                    閉じる
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      );
    } else {
      const n = notices.find((x) => x.id === selected.id);
      if (n) {
        popover = (
          <div className="popover" style={popoverPos} onClick={(e) => e.stopPropagation()}>
            <div className={`level-${n.level}`}>
              記法チェック（{n.level === "error" ? "エラー" : n.level === "warning" ? "警告" : "情報"}）
            </div>
            <div>{n.message}</div>
            <div className="change">{text.slice(n.start, n.end)}</div>
            <div className="actions">
              <button className="small" onClick={() => props.onAckNotice(n.id)}>
                確認済みにする
              </button>
              <button className="small" onClick={() => props.onSelect(null)}>
                閉じる
              </button>
            </div>
          </div>
        );
      }
    }
  }

  return (
    <div className="diff-view" ref={containerRef}>
      {nodes}
      {popover}
    </div>
  );
});
