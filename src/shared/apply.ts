/**
 * 採用された提案だけを原文に適用する。
 * 不変条件: accepted が空なら戻り値は text と完全に同一。
 */
export interface Replaceable {
  id: string;
  start: number;
  end: number;
  replacement: string;
}

export interface Range {
  start: number;
  end: number;
}

export function rangesOverlap(a: Range, b: Range): boolean {
  return a.start < b.end && b.start < a.end;
}

export function applyDecisions(text: string, suggestions: readonly Replaceable[], accepted: ReadonlySet<string>): string {
  const chosen = suggestions.filter((s) => accepted.has(s.id)).sort((a, b) => a.start - b.start);
  if (chosen.length === 0) return text;
  const parts: string[] = [];
  let cursor = 0;
  for (const s of chosen) {
    if (s.start < cursor) throw new Error(`採用済みの提案が重複しています: ${s.id}`);
    if (s.start < 0 || s.end > text.length || s.end < s.start) throw new Error(`提案の範囲が不正です: ${s.id}`);
    parts.push(text.slice(cursor, s.start), s.replacement);
    cursor = s.end;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
}

/** 範囲が重なる提案同士の対応表（id → 重なる相手の id 一覧） */
export function buildConflictMap(suggestions: readonly (Range & { id: string })[]): Map<string, string[]> {
  const sorted = [...suggestions].sort((a, b) => a.start - b.start);
  const map = new Map<string, string[]>();
  const active: (Range & { id: string })[] = [];
  for (const s of sorted) {
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i]!.end <= s.start) active.splice(i, 1);
    }
    for (const a of active) {
      if (!rangesOverlap(a, s)) continue;
      map.set(a.id, [...(map.get(a.id) ?? []), s.id]);
      map.set(s.id, [...(map.get(s.id) ?? []), a.id]);
    }
    active.push(s);
  }
  return map;
}

/** 重なり合う提案をまとめた区間（表示用） */
export interface Cluster extends Range {
  ids: string[];
}

export function buildClusters(suggestions: readonly (Range & { id: string })[]): Cluster[] {
  const sorted = [...suggestions].sort((a, b) => a.start - b.start || a.end - b.end);
  const clusters: Cluster[] = [];
  for (const s of sorted) {
    const last = clusters.at(-1);
    if (last && s.start < last.end) {
      last.end = Math.max(last.end, s.end);
      last.ids.push(s.id);
    } else {
      clusters.push({ start: s.start, end: s.end, ids: [s.id] });
    }
  }
  return clusters;
}
