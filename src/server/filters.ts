import { MARKUP_CHAR_PATTERN, overlapsTokens, type ProtectedToken } from "../shared/hameln";
import type { LocatedSuggestion } from "../shared/schema";

export interface FilterResult {
  kept: LocatedSuggestion[];
  droppedMarkup: number;
  droppedProtected: number;
}

/**
 * 提案を適用すると保護語が消える（書き換わる）か。
 * 提案範囲と重なる保護語の出現それぞれについて、提案適用後もその語が残っているかを確認する。
 * 原文に保護語が無い箇所（例: 登録語の誤記）を直す提案は対象外。
 */
function breaksProtectedTerm(text: string, s: LocatedSuggestion, terms: readonly string[]): boolean {
  for (const term of terms) {
    const from = Math.max(0, s.start - term.length + 1);
    const windowText = text.slice(from, s.end + term.length - 1);
    let idx = windowText.indexOf(term);
    while (idx >= 0) {
      const occStart = from + idx;
      const occEnd = occStart + term.length;
      if (occStart < s.end && s.start < occEnd) {
        const winStart = Math.min(occStart, s.start);
        const winEnd = Math.max(occEnd, s.end);
        const after = text.slice(winStart, s.start) + s.replacement + text.slice(s.end, winEnd);
        if (!after.includes(term)) return true;
      }
      idx = windowText.indexOf(term, idx + 1);
    }
  }
  return false;
}

export function filterSuggestions(
  text: string,
  suggestions: readonly LocatedSuggestion[],
  tokens: readonly ProtectedToken[],
  terms: readonly string[],
): FilterResult {
  const kept: LocatedSuggestion[] = [];
  let droppedMarkup = 0;
  let droppedProtected = 0;
  for (const original of suggestions) {
    const s = touchesMarkup(tokens, original) ? (trimAwayFromMarkup(text, original, tokens) ?? original) : original;
    if (touchesMarkup(tokens, s)) {
      droppedMarkup++;
      continue;
    }
    // character（呼び方の食い違い）は登録された呼称へ置き換えること自体が目的なので保護語の判定から除外する
    if (s.category !== "character" && breaksProtectedTerm(text, s, terms)) {
      droppedProtected++;
      continue;
    }
    kept.push(s);
  }
  return { kept, droppedMarkup, droppedProtected };
}

function touchesMarkup(tokens: readonly ProtectedToken[], s: { start: number; end: number; replacement: string }): boolean {
  return overlapsTokens(tokens, s.start, s.end) || MARKUP_CHAR_PATTERN.test(s.replacement);
}

/**
 * 記号トークンにかかる提案を、原文と置換の共通する先頭・末尾を削って救済する。
 * 例: ルビ直後の脱字・誤字で、モデルが前後の文字として「》」を含めた場合（`》わ`→`》は` を `わ`→`は` に）。
 * 純粋な挿入で原文側が空になる場合は、記号でない前後1文字を文脈として残す。救済できなければ null。
 */
export function trimAwayFromMarkup(
  text: string,
  s: LocatedSuggestion,
  tokens: readonly ProtectedToken[],
): LocatedSuggestion | null {
  const o = Array.from(s.original);
  const r = Array.from(s.replacement);
  let p = 0;
  while (p < o.length && p < r.length && o[p] === r[p]) p++;
  let q = 0;
  while (q < o.length - p && q < r.length - p && o[o.length - 1 - q] === r[r.length - 1 - q]) q++;

  const units = (chars: string[]) => chars.join("").length;
  const build = (prefixKeep: number, suffixKeep: number): LocatedSuggestion => {
    const start = s.start + units(o.slice(0, p - prefixKeep));
    const end = s.end - units(o.slice(o.length - (q - suffixKeep)));
    return {
      ...s,
      start,
      end,
      original: text.slice(start, end),
      replacement: r.slice(p - prefixKeep, r.length - (q - suffixKeep)).join(""),
    };
  };

  const candidates: LocatedSuggestion[] = [];
  if (o.length - p - q >= 1) candidates.push(build(0, 0));
  else {
    if (p > 0) candidates.push(build(1, 0)); // 直前の1文字を文脈に残す
    if (q > 0) candidates.push(build(0, 1)); // 直後の1文字を文脈に残す
  }
  return candidates.find((c) => c.original.length > 0 && c.original !== c.replacement && !touchesMarkup(tokens, c)) ?? null;
}
