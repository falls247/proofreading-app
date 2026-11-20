import type { Block, Chunk } from "../shared/paragraphs";
import type { LocatedSuggestion, SuggestionRaw, UnlocatedSuggestion } from "../shared/schema";

/**
 * モデルが返した original を原文から完全一致検索してオフセットを確定する。
 * モデルが返すオフセットは使わない。曖昧・不一致は unlocated に回す。
 */
export interface LocateResult {
  located: LocatedSuggestion[];
  unlocated: UnlocatedSuggestion[];
  duplicates: number;
}

function occurrences(haystack: string, needle: string, offset: number): number[] {
  const found: number[] = [];
  let from = 0;
  for (;;) {
    const idx = haystack.indexOf(needle, from);
    if (idx < 0) break;
    found.push(offset + idx);
    from = idx + 1;
  }
  return found;
}

/** contextBefore が直前の原文と一致するか（段落先頭で途切れる場合は後方一致で判定） */
function contextMatches(text: string, blockStart: number, pos: number, context: string): boolean {
  if (!context) return false;
  const available = text.slice(Math.max(blockStart, pos - context.length), pos);
  return available.length === context.length ? available === context : context.endsWith(available) && available.length > 0;
}

const MARKUP_CHARS = /[|｜《》]/g;

/** 検索用の段落テキストと、その各文字が原文のどこにあるかの対応 */
interface SearchView {
  text: string;
  /** view の i 文字目（UTF-16）が原文の何文字目か */
  map: number[];
}

function identityView(text: string, block: Block): SearchView {
  return {
    text: text.slice(block.start, block.end),
    map: Array.from({ length: block.end - block.start }, (_, i) => block.start + i),
  };
}

/**
 * ハーメルン記法を取り除いた段落テキスト（傍点は中身、ルビは親文字だけを残し、タグは削除）。
 * モデルがルビの読みや記号を省いて引用した場合の検索に使う。
 */
export function markupFreeView(text: string, block: Block): SearchView {
  const s = text.slice(block.start, block.end);
  const re = /《《([^》\n]*)》》|[|｜]([^|｜《》\n]*)《[^《》\n]*》|《[^《》\n]*》/g;
  let out = "";
  const map: number[] = [];
  const keep = (from: number, to: number) => {
    for (let i = from; i < to; i++) {
      out += s[i];
      map.push(block.start + i);
    }
  };
  let cursor = 0;
  for (const m of s.matchAll(re)) {
    keep(cursor, m.index);
    if (m[1] !== undefined) keep(m.index + 2, m.index + 2 + m[1].length);
    else if (m[2] !== undefined) keep(m.index + 1, m.index + 1 + m[2].length);
    cursor = m.index + m[0].length;
  }
  keep(cursor, s.length);
  return { text: out, map };
}

/**
 * original/replacement の共通する先頭・末尾を削った「変更部分（核）」を、削った側の文字を手がかりに段落内で探す。
 * まず原文のまま、次に記法を取り除いた段落で探す。手がかりは長い順に試し、一意に決まった時だけ採用する。
 * 純粋な挿入は隣の1文字を核に含める。核は原文上で連続していなければならない。
 */
export function locateByCore(
  text: string,
  block: Block,
  original: string,
  replacement: string,
): { start: number; original: string; replacement: string } | null {
  const o = Array.from(original);
  const r = Array.from(replacement);
  let p = 0;
  while (p < o.length && p < r.length && o[p] === r[p]) p++;
  let q = 0;
  while (q < o.length - p && q < r.length - p && o[o.length - 1 - q] === r[r.length - 1 - q]) q++;
  if (o.length - p - q === 0) {
    // 純粋な挿入: 隣の1文字を核に含める
    if (q > 0) q--;
    else if (p > 0) p--;
    else return null;
  }
  const core = o.slice(p, o.length - q).join("");
  const coreReplacement = r.slice(p, r.length - q).join("");
  if (new RegExp(MARKUP_CHARS.source).test(core)) return null;

  const views: [SearchView, (s: string) => string][] = [
    [identityView(text, block), (s) => s],
    [markupFreeView(text, block), (s) => s.replace(MARKUP_CHARS, "")],
  ];
  for (const [view, clean] of views) {
    const tryNeedle = (before: string, after: string): number | null => {
      const found = occurrences(view.text, before + core + after, 0);
      if (found.length !== 1) return null;
      const vs = found[0]! + before.length;
      const realStart = view.map[vs]!;
      const realEnd = view.map[vs + core.length - 1]! + 1;
      return realEnd - realStart === core.length ? realStart : null;
    };
    for (let n = p; n >= 1; n--) {
      const before = clean(o.slice(p - n, p).join(""));
      const pos = before ? tryNeedle(before, "") : null;
      if (pos !== null) return { start: pos, original: core, replacement: coreReplacement };
    }
    for (let m = q; m >= 1; m--) {
      const after = clean(o.slice(o.length - q, o.length - q + m).join(""));
      const pos = after ? tryNeedle("", after) : null;
      if (pos !== null) return { start: pos, original: core, replacement: coreReplacement };
    }
  }
  return null;
}

export function locateSuggestions(
  text: string,
  blocks: readonly Block[],
  chunk: Chunk,
  raws: readonly SuggestionRaw[],
  newId: () => string,
): LocateResult {
  const located: LocatedSuggestion[] = [];
  const unlocated: UnlocatedSuggestion[] = [];
  const seen = new Set<string>();
  let duplicates = 0;

  const chunkStart = blocks[chunk.fromBlock]!.start;
  const chunkEnd = blocks[chunk.toBlock]!.end;

  for (const raw of raws) {
    const base = {
      id: newId(),
      paragraphId: raw.paragraphId,
      original: raw.original,
      replacement: raw.replacement,
      category: raw.category,
      severity: raw.category === "character" ? ("suggestion" as const) : raw.severity,
      reason: raw.reason,
    };
    if (raw.original.length === 0 || raw.original === raw.replacement) continue;

    const inChunk = raw.paragraphId >= chunk.fromBlock && raw.paragraphId <= chunk.toBlock;
    const block = inChunk ? blocks[raw.paragraphId] : undefined;

    let candidates: number[] = [];
    let searchBlockStart = chunkStart;
    if (block) {
      candidates = occurrences(text.slice(block.start, block.end), raw.original, block.start);
      searchBlockStart = block.start;
    }
    // 段落IDの取り違えに備え、指定段落で見つからなければチャンク全体で一意なら採用
    if (candidates.length === 0) {
      const inWholeChunk = occurrences(text.slice(chunkStart, chunkEnd), raw.original, chunkStart);
      if (inWholeChunk.length === 1) {
        candidates = inWholeChunk;
        const owner = blocks.find((b) => b.start <= inWholeChunk[0]! && inWholeChunk[0]! < b.end);
        if (owner) {
          base.paragraphId = owner.id;
          searchBlockStart = owner.start;
        }
      } else if (!block) {
        unlocated.push({ ...base, why: "invalid_paragraph" });
        continue;
      }
    }

    if (candidates.length > 1) {
      const byContext = candidates.filter((p) => contextMatches(text, searchBlockStart, p, raw.contextBefore));
      candidates = byContext;
      if (candidates.length !== 1) {
        unlocated.push({ ...base, why: "ambiguous" });
        continue;
      }
    }
    let length = raw.original.length;
    if (candidates.length === 0) {
      // 引用が原文と一致しない場合（例: ルビを省いて「八幡》わ」と引用）、変更部分だけで位置を特定できれば救済する
      const rescued = block ? locateByCore(text, block, raw.original, raw.replacement) : null;
      if (!rescued) {
        unlocated.push({ ...base, why: "not_found" });
        continue;
      }
      candidates = [rescued.start];
      length = rescued.original.length;
      base.original = rescued.original;
      base.replacement = rescued.replacement;
    }

    const start = candidates[0]!;
    const end = start + length;
    const key = `${start}:${end}:${raw.replacement}`;
    if (seen.has(key)) {
      duplicates++;
      continue;
    }
    seen.add(key);
    located.push({ ...base, start, end });
  }
  located.sort((a, b) => a.start - b.start);
  return { located, unlocated, duplicates };
}
