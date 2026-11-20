import { tokenContaining, type ProtectedToken } from "./hameln";

/**
 * 本文を「ブロック」に分割する。ブロック = 1行（改行で区切られた段落）。
 * 1行が上限を超える場合のみ、文末記号の後ろで分割する（記号トークンやサロゲートペアの途中では切らない）。
 * ブロックIDはプロンプトの <p id> と API の paragraphId に使う。同じ本文・同じ上限なら常に同じ結果になる。
 */
export interface Block {
  id: number;
  start: number;
  end: number;
}

export interface Chunk {
  index: number;
  /** 先頭ブロックID（含む） */
  fromBlock: number;
  /** 末尾ブロックID（含む） */
  toBlock: number;
}

const SENTENCE_END = new Set(["。", "！", "？", "!", "?", "」", "』", "）", ")", "…", "　"]);

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

/** 分割位置 p を、トークン内部・サロゲートペアの間にならないよう調整する */
function safeSplitPoint(text: string, p: number, min: number, tokens: readonly ProtectedToken[]): number {
  let q = p;
  const t = tokenContaining(tokens, q);
  if (t) q = t.start > min ? t.start : t.end;
  if (q > min && q < text.length && isHighSurrogate(text.charCodeAt(q - 1))) q--;
  return q;
}

export function splitBlocks(text: string, maxChars: number, tokens: readonly ProtectedToken[] = []): Block[] {
  const lines: { start: number; end: number }[] = [];
  let lineStart = 0;
  for (const m of text.matchAll(/\r\n|\n|\r/g)) {
    lines.push({ start: lineStart, end: m.index! });
    lineStart = m.index! + m[0].length;
  }
  lines.push({ start: lineStart, end: text.length });

  const blocks: Block[] = [];
  for (const line of lines) {
    let pos = line.start;
    while (line.end - pos > maxChars) {
      const limit = pos + maxChars;
      let split = -1;
      for (let p = limit; p > pos + Math.floor(maxChars / 2); p--) {
        if (SENTENCE_END.has(text[p - 1]!)) {
          split = p;
          break;
        }
      }
      if (split < 0) split = limit;
      split = safeSplitPoint(text, split, pos, tokens);
      if (split <= pos) split = limit; // 調整で進めなくなった場合の保険
      blocks.push({ id: blocks.length, start: pos, end: split });
      pos = split;
    }
    blocks.push({ id: blocks.length, start: pos, end: line.end });
  }
  return blocks;
}

export function isBlankBlock(text: string, block: Block): boolean {
  return /^[\s　]*$/u.test(text.slice(block.start, block.end));
}

/** ブロックを順に詰めてチャンク化する。1チャンクの文字数は maxChars 以下（単一ブロックが上限ちょうどの場合を含む） */
export function chunkBlocks(blocks: readonly Block[], maxChars: number): Chunk[] {
  const chunks: Chunk[] = [];
  let from = -1;
  let size = 0;
  for (const b of blocks) {
    const len = b.end - b.start;
    if (from >= 0 && size + len > maxChars) {
      chunks.push({ index: chunks.length, fromBlock: from, toBlock: b.id - 1 });
      from = -1;
      size = 0;
    }
    if (from < 0) from = b.id;
    size += len;
  }
  if (from >= 0) chunks.push({ index: chunks.length, fromBlock: from, toBlock: blocks.at(-1)!.id });
  return chunks;
}
