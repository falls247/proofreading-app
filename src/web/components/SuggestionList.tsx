import { memo } from "react";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  type Category,
  type LocatedSuggestion,
  type Notice,
  type UnlocatedSuggestion,
} from "../../shared/schema";
import type { Decision } from "../state";
import { ChangeDiff, type Selection } from "./DiffView";

export type StatusFilter = "all" | Decision;

interface Props {
  suggestions: LocatedSuggestion[];
  unlocated: UnlocatedSuggestion[];
  notices: Notice[];
  ackedNotices: Record<string, true>;
  decisions: Record<string, Decision>;
  hiddenCategories: ReadonlySet<Category>;
  statusFilter: StatusFilter;
  selected: Selection | null;
  onToggleCategory: (c: Category) => void;
  onStatusFilter: (s: StatusFilter) => void;
  onSelect: (sel: Selection) => void;
  onDecide: (ids: string[], decision: Decision) => void;
  onAckNotice: (id: string, acked: boolean) => void;
}

const WHY_LABELS: Record<UnlocatedSuggestion["why"], string> = {
  not_found: "本文中に引用が見つからない",
  ambiguous: "同じ文字列が複数あり位置を特定できない",
  invalid_paragraph: "段落番号が不正",
  client_mismatch: "本文と位置が一致しない",
};

const LEVEL_LABELS = { error: "エラー", warning: "警告", info: "情報" } as const;

export const SuggestionList = memo(function SuggestionList(props: Props) {
  const { suggestions, decisions, hiddenCategories, statusFilter } = props;
  const d = (id: string): Decision => decisions[id] ?? "pending";

  const counts = { pending: 0, accepted: 0, rejected: 0 };
  const perCategory = new Map<Category, number>();
  for (const s of suggestions) {
    counts[d(s.id)]++;
    perCategory.set(s.category, (perCategory.get(s.category) ?? 0) + 1);
  }
  const visible = suggestions.filter(
    (s) => !hiddenCategories.has(s.category) && (statusFilter === "all" || d(s.id) === statusFilter),
  );
  const visiblePending = visible.filter((s) => d(s.id) === "pending").map((s) => s.id);
  const unlocated = props.unlocated.filter((u) => !hiddenCategories.has(u.category));
  const openNotices = props.notices.filter((n) => !props.ackedNotices[n.id]);

  return (
    <div className="side-list">
      <div className="side-section">
        <div>
          提案 {suggestions.length}件（未判断 {counts.pending} ／ 採用 {counts.accepted} ／ 却下 {counts.rejected}）
        </div>
        <div className="filters">
          {CATEGORIES.filter((c) => perCategory.has(c)).map((c) => (
            <button
              key={c}
              className={`chip cat-${c}${hiddenCategories.has(c) ? " off" : ""}`}
              onClick={() => props.onToggleCategory(c)}
              title={hiddenCategories.has(c) ? "クリックで表示" : "クリックで非表示"}
            >
              <span className={`cat-badge cat-${c}`}>{CATEGORY_LABELS[c]}</span> {perCategory.get(c)}
            </button>
          ))}
        </div>
        <div className="actions">
          <select value={statusFilter} onChange={(e) => props.onStatusFilter(e.target.value as StatusFilter)}>
            <option value="all">すべて</option>
            <option value="pending">未判断</option>
            <option value="accepted">採用</option>
            <option value="rejected">却下</option>
          </select>
          <button className="small" disabled={visiblePending.length === 0} onClick={() => props.onDecide(visiblePending, "accepted")}>
            表示中の未判断を全て採用
          </button>
          <button className="small" disabled={visiblePending.length === 0} onClick={() => props.onDecide(visiblePending, "rejected")}>
            全て却下
          </button>
        </div>
      </div>

      <div className="side-scroll">
        {visible.map((s) => {
          const st = d(s.id);
          const isSel = props.selected?.kind === "suggestion" && props.selected.id === s.id;
          return (
            <div
              key={s.id}
              className={`list-item${isSel ? " selected" : ""}`}
              onClick={() => props.onSelect({ kind: "suggestion", id: s.id, scroll: true })}
            >
              <div className="row">
                <span className={`cat-badge cat-${s.category}`}>{CATEGORY_LABELS[s.category]}</span>
                <span className="grow change">
                  <ChangeDiff original={s.original} replacement={s.replacement} />
                </span>
                <span className={`status-${st}`}>{st === "accepted" ? "✓" : st === "rejected" ? "✗" : ""}</span>
                <button
                  className="small"
                  title="採用"
                  disabled={st === "accepted"}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onDecide([s.id], "accepted");
                  }}
                >
                  ✓
                </button>
                <button
                  className="small"
                  title="却下"
                  disabled={st === "rejected"}
                  onClick={(e) => {
                    e.stopPropagation();
                    props.onDecide([s.id], "rejected");
                  }}
                >
                  ✗
                </button>
              </div>
              <div className="reason">{s.reason}</div>
            </div>
          );
        })}
        {visible.length === 0 && <div className="list-item muted">表示する提案はありません</div>}

        {props.notices.length > 0 && (
          <>
            <div className="group-title">
              記法チェック {props.notices.length}件（未確認 {openNotices.length}）
            </div>
            {props.notices.map((n) => {
              const acked = !!props.ackedNotices[n.id];
              const isSel = props.selected?.kind === "notice" && props.selected.id === n.id;
              return (
                <div
                  key={n.id}
                  className={`list-item${isSel ? " selected" : ""}`}
                  onClick={() => !acked && props.onSelect({ kind: "notice", id: n.id, scroll: true })}
                >
                  <div className="row">
                    <span className={`level-${n.level}`}>{LEVEL_LABELS[n.level]}</span>
                    <span className={`grow wrap${acked ? " muted" : ""}`}>{n.message}</span>
                    <label className="muted" onClick={(e) => e.stopPropagation()}>
                      <input type="checkbox" checked={acked} onChange={(e) => props.onAckNotice(n.id, e.target.checked)} /> 確認済み
                    </label>
                  </div>
                </div>
              );
            })}
          </>
        )}

        {unlocated.length > 0 && (
          <>
            <div className="group-title">位置を特定できなかった提案 {unlocated.length}件（本文には反映されません）</div>
            {unlocated.map((u) => (
              <div key={u.id} className="list-item">
                <div className="row">
                  <span className={`cat-badge cat-${u.category}`}>{CATEGORY_LABELS[u.category]}</span>
                  <span className="grow change">
                    <ChangeDiff original={u.original} replacement={u.replacement} />
                  </span>
                </div>
                <div className="reason">
                  {u.reason}（段落{u.paragraphId}・{WHY_LABELS[u.why]}）
                </div>
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
});
