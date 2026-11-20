import type { WorkProfile } from "./schema";

/** 用語集の1行から語を取り出す（「語: メモ」「語：メモ」形式に対応） */
export function glossaryTerm(line: string): string {
  return line.split(/[:：]/)[0]!.trim();
}

function allTerms(work: WorkProfile): string[] {
  const terms: string[] = [];
  for (const line of work.glossary.split(/\r?\n/)) {
    const t = glossaryTerm(line);
    if (t) terms.push(t);
  }
  for (const ch of work.characters) {
    terms.push(ch.name.trim(), ...ch.aliases.map((a) => a.trim()));
  }
  return terms.filter(Boolean);
}

const charLength = (s: string) => [...s].length;

/**
 * 保護語 = 用語集の語 ∪ キャラ名 ∪ 別名・愛称（読みは除外）。
 * 1文字の語は誤爆が多いため除外する。長い順に並べる。
 */
export function protectedTerms(work: WorkProfile | null): string[] {
  if (!work) return [];
  const set = new Set(allTerms(work).filter((t) => charLength(t) >= 2));
  return [...set].sort((a, b) => b.length - a.length);
}

/** 保護語から除外される1文字の語（設定画面での警告用） */
export function singleCharTerms(work: WorkProfile): string[] {
  return [...new Set(allTerms(work).filter((t) => charLength(t) === 1))];
}
