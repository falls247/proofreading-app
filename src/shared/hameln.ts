import type { MarkupSettings, Notice, NoticeLevel } from "./schema";

/**
 * ハーメルン（syosetu.org）記法の字句解析。
 *
 * - 記号トークン（| 《 》 《《 》》 《タグ》 等）を「保護範囲」として抽出する。保護範囲はモデルの提案で変更させない。
 * - 構文エラー（ルビの閉じ忘れ、タグの開閉不一致など）を Notice として返す。
 *
 * 仕様は公式ヘルプを確認できていないため第三者解説からの推定に基づく。タグ名や追加の保護パターンは設定で調整する。
 */

export type TokenKind =
  | "ruby_start"
  | "ruby_open"
  | "ruby_close"
  | "emph_open"
  | "emph_close"
  | "tag"
  | "bracket"
  | "pattern";

export interface ProtectedToken {
  start: number;
  end: number;
  kind: TokenKind;
}

export interface MarkupAnalysis {
  /** start 昇順、互いに重ならない */
  tokens: ProtectedToken[];
  notices: Notice[];
}

/** 提案の置換文字列に含まれてはならない記法文字 */
export const MARKUP_CHAR_PATTERN = /[|｜《》]/;

/** ルビ・親文字の上限（全角）。半角英数のみなら RUBY_MAX_ASCII */
const RUBY_MAX = 20;
const RUBY_MAX_ASCII = 60;
const TAG_NAME = /^[A-Za-z#][A-Za-z0-9_#.-]*$/;
const HAN = /[\p{Script=Han}々〆ヶ]/u;
const KANA_ONLY = /^[\p{Script=Hiragana}\p{Script=Katakana}ー・゛゜]+$/u;
const ASCII_ONLY = /^[\x20-\x7E]+$/;

interface TagEvent {
  name: string;
  close: boolean;
  start: number;
  end: number;
}

export function compilePatterns(patterns: readonly string[]): { regexps: RegExp[]; errors: string[] } {
  const regexps: RegExp[] = [];
  const errors: string[] = [];
  for (const p of patterns) {
    try {
      regexps.push(new RegExp(p, "gu"));
    } catch (e) {
      errors.push(`${p}: ${(e as Error).message}`);
    }
  }
  return { regexps, errors };
}

function rubyLimitExceeded(s: string): boolean {
  return ASCII_ONLY.test(s) ? s.length > RUBY_MAX_ASCII : [...s].length > RUBY_MAX;
}

export function analyzeMarkup(text: string, settings: MarkupSettings): MarkupAnalysis {
  const tokens: ProtectedToken[] = [];
  const notices: Notice[] = [];
  const tagEvents: TagEvent[] = [];

  const notice = (level: NoticeLevel, code: string, start: number, end: number, message: string) => {
    notices.push({ id: `mk-${code}-${start}-${end}`, level, code, start, end, message });
  };
  const token = (start: number, end: number, kind: TokenKind) => tokens.push({ start, end, kind });

  // 追加保護パターンの範囲を先に確定し、記法の走査対象から除外する
  const patternRanges: { start: number; end: number }[] = [];
  for (const re of compilePatterns(settings.extraProtectedPatterns).regexps) {
    for (const m of text.matchAll(re)) {
      if (m[0].length === 0 || m.index === undefined) continue;
      patternRanges.push({ start: m.index, end: m.index + m[0].length });
    }
  }
  patternRanges.sort((a, b) => a.start - b.start);
  const mergedPatterns: { start: number; end: number }[] = [];
  for (const r of patternRanges) {
    const last = mergedPatterns.at(-1);
    if (last && r.start < last.end) last.end = Math.max(last.end, r.end);
    else mergedPatterns.push({ ...r });
  }
  for (const r of mergedPatterns) token(r.start, r.end, "pattern");
  let patternCursor = 0;
  /** i が保護パターン内なら、その終端を返す */
  const patternEndAt = (i: number): number | null => {
    while (patternCursor < mergedPatterns.length && mergedPatterns[patternCursor]!.end <= i) patternCursor++;
    const r = mergedPatterns[patternCursor];
    return r && r.start <= i ? r.end : null;
  };

  const lineBreak = /\r\n|\n|\r/g;
  let lineStart = 0;
  const lines: { start: number; end: number }[] = [];
  for (const m of text.matchAll(lineBreak)) {
    lines.push({ start: lineStart, end: m.index! });
    lineStart = m.index! + m[0].length;
  }
  lines.push({ start: lineStart, end: text.length });

  const knownNames = new Set<string>();
  const voidNames = new Set<string>();
  for (const raw of settings.knownTags) {
    const name = raw.trim();
    if (name.endsWith("/")) voidNames.add(name.slice(0, -1).toLowerCase());
    else knownNames.add(name.toLowerCase());
  }

  for (const line of lines) {
    // 行内で次に現れる文字の位置（無ければ -1）。保護パターン内は対象外にしない（単純化）
    const find = (ch: string, from: number) => {
      const idx = text.indexOf(ch, from);
      return idx >= 0 && idx < line.end ? idx : -1;
    };

    let i = line.start;
    while (i < line.end) {
      const skipTo = patternEndAt(i);
      if (skipTo !== null) {
        i = skipTo;
        continue;
      }
      const c = text[i]!;

      if (c === "|" || c === "｜") {
        const j = find("《", i + 1);
        if (j < 0) {
          if (c === "|") {
            token(i, i + 1, "ruby_start");
            notice("error", "ruby_no_reading", i, i + 1, "ルビ開始記号「|」の後に《ルビ》がありません");
          }
          i++;
          continue;
        }
        const k = find("》", j + 1);
        const base = text.slice(i + 1, j);
        token(i, i + 1, "ruby_start");
        token(j, j + 1, "ruby_open");
        if (c === "｜") {
          notice(
            "warning",
            "ruby_fullwidth_bar",
            i,
            i + 1,
            "全角「｜」はハーメルンではルビ開始記号として認識されない可能性があります（半角「|」を推奨・未確認）",
          );
        }
        if (base.length === 0) notice("warning", "ruby_empty_base", i, j + 1, "ルビの親文字が空です");
        else if (rubyLimitExceeded(base))
          notice("warning", "ruby_base_too_long", i, j, `ルビの親文字が長すぎます（${RUBY_MAX}字まで）`);
        if (k < 0) {
          notice("error", "ruby_unclosed", i, j + 1, "ルビの閉じ記号「》」がありません");
          i = j + 1;
          continue;
        }
        token(k, k + 1, "ruby_close");
        const reading = text.slice(j + 1, k);
        if (reading.length === 0) notice("error", "ruby_empty", j, k + 1, "ルビが空です");
        else if (rubyLimitExceeded(reading))
          notice("warning", "ruby_too_long", j, k + 1, `ルビが長すぎます（${RUBY_MAX}字、半角英数${RUBY_MAX_ASCII}字まで）`);
        i = k + 1;
        continue;
      }

      if (c === "《") {
        if (text[i + 1] === "《" && i + 1 < line.end) {
          const k = text.indexOf("》》", i + 2);
          if (k < 0 || k + 2 > line.end) {
            token(i, i + 2, "emph_open");
            notice("error", "emph_unclosed", i, i + 2, "傍点の閉じ記号「》》」がありません");
            i += 2;
            continue;
          }
          token(i, i + 2, "emph_open");
          token(k, k + 2, "emph_close");
          if (k === i + 2) notice("warning", "emph_empty", i, k + 2, "傍点の中身が空です");
          i = k + 2;
          continue;
        }
        const k = find("》", i + 1);
        if (k < 0) {
          token(i, i + 1, "bracket");
          notice("error", "bracket_unclosed", i, i + 1, "「《」に対応する「》」がありません");
          i++;
          continue;
        }
        const inner = text.slice(i + 1, k);
        const isClose = inner.startsWith("/");
        const body = isClose ? inner.slice(1) : inner;
        const colon = body.indexOf(":");
        const name = colon >= 0 ? body.slice(0, colon) : body;
        const hasArgs = colon >= 0;
        const lower = name.toLowerCase();
        const nameLike = TAG_NAME.test(name) || knownNames.has(lower) || voidNames.has(lower);
        const isTag = name.length > 0 && nameLike && (!hasArgs || (settings.allowTagArgs && !isClose));
        if (isTag) {
          token(i, k + 1, "tag");
          tagEvents.push({ name: lower, close: isClose, start: i, end: k + 1 });
          i = k + 1;
          continue;
        }
        // タグでもルビでもない《…》。記号は保護し、ルビ開始記号の付け忘れらしければ通知
        token(i, i + 1, "bracket");
        token(k, k + 1, "bracket");
        if (i > line.start && HAN.test(text[i - 1]!) && KANA_ONLY.test(inner)) {
          let runStart = i - 1;
          while (runStart > line.start && HAN.test(text[runStart - 1]!)) runStart--;
          notice(
            "warning",
            "ruby_missing_bar",
            runStart,
            k + 1,
            "ルビ開始記号「|」が無いため、ハーメルンではルビにならない可能性があります",
          );
        }
        i = k + 1;
        continue;
      }

      if (c === "》") {
        token(i, i + 1, "bracket");
        notice("warning", "bracket_stray", i, i + 1, "対応する「《」が無い「》」があります");
        i++;
        continue;
      }
      i++;
    }
  }

  // タグの開閉の対応付け（段落をまたいでよい）
  const closedNames = new Set(tagEvents.filter((e) => e.close).map((e) => e.name));
  const stack: TagEvent[] = [];
  for (const ev of tagEvents) {
    if (voidNames.has(ev.name)) continue;
    if (!ev.close) {
      if (!knownNames.has(ev.name)) {
        notice("info", "tag_unknown", ev.start, ev.end, `未登録のタグ名「${ev.name}」です（設定の既知タグ名に追加できます）`);
      }
      if (closedNames.has(ev.name) || knownNames.has(ev.name)) stack.push(ev);
      continue;
    }
    const idx = stack.map((s) => s.name).lastIndexOf(ev.name);
    if (idx < 0) {
      notice("error", "tag_close_without_open", ev.start, ev.end, `閉じタグ「${ev.name}」に対応する開始タグがありません`);
      continue;
    }
    if (idx !== stack.length - 1) {
      notice("error", "tag_crossed", ev.start, ev.end, `タグ「${ev.name}」の入れ子が交差しています`);
      for (const open of stack.slice(idx + 1)) {
        notice("error", "tag_unclosed", open.start, open.end, `タグ「${open.name}」が閉じられていません`);
      }
    }
    stack.length = idx;
  }
  for (const open of stack) {
    notice("error", "tag_unclosed", open.start, open.end, `タグ「${open.name}」が閉じられていません`);
  }

  tokens.sort((a, b) => a.start - b.start || a.end - b.end);
  // 保護パターンと記法トークンが重なった場合は結合し、非重複を保証する
  const merged: ProtectedToken[] = [];
  for (const t of tokens) {
    const last = merged.at(-1);
    if (last && t.start < last.end) last.end = Math.max(last.end, t.end);
    else merged.push({ ...t });
  }
  notices.sort((a, b) => a.start - b.start || a.end - b.end);
  return { tokens: merged, notices };
}

/** [start, end) が保護トークンのいずれかと重なるか（tokens は start 昇順・非重複） */
export function overlapsTokens(tokens: readonly ProtectedToken[], start: number, end: number): boolean {
  let lo = 0;
  let hi = tokens.length;
  // end > start となる最初のトークンを二分探索
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tokens[mid]!.end <= start) lo = mid + 1;
    else hi = mid;
  }
  const t = tokens[lo];
  return t !== undefined && t.start < end;
}

/** 位置 p がトークンの内側（境界を除く）にあれば、そのトークンを返す */
export function tokenContaining(tokens: readonly ProtectedToken[], p: number): ProtectedToken | undefined {
  for (const t of tokens) {
    if (t.start >= p) break;
    if (t.start < p && p < t.end) return t;
  }
  return undefined;
}
