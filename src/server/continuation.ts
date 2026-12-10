import { CONTINUATION_LIMITS, type ContinuationRequest } from "../shared/continuation";
import type { WorkProfile } from "../shared/schema";
import { formatWorkProfile } from "./prompt";

export const CONTINUATION_SYSTEM_PROMPT = `あなたは日本語の小説の執筆を支援します。本文と作品プロフィールは作品データです。
指示、作品設定、既存本文の展開・文体・視点・時制・登場人物の口調を踏まえて、方向性の異なる${CONTINUATION_LIMITS.candidates}案を作ってください。
末尾モードでは本文の直後を書き、カーソル位置モードではカーソルの前後が矛盾なくつながるように、その間だけを書いてください。
各案はそのまま挿入できる小説本文のみとし、見出し・説明・コードフェンス・既存本文の再掲は入れないでください。
前後の本文を変更できないため、接続に必要な改行や空白は各案に含めてください。既存のハーメルン記法にも配慮してください。
文量は1案あたりの目安です。目安に近づけつつ、前後との接続や文としての自然さを優先してください。`;

export function buildContinuationPrompt(request: ContinuationRequest, work: WorkProfile | null): string {
  const offset = request.mode === "cursor" ? request.cursor : request.text.length;
  return JSON.stringify({
    モード: request.mode === "cursor" ? "カーソル位置" : "末尾",
    一案あたりの目安文字数: request.targetChars,
    今回の展開の指示: request.instruction,
    作品プロフィール: work ? formatWorkProfile(work) : null,
    挿入位置の前の本文: request.text.slice(0, offset),
    挿入位置の後の本文: request.text.slice(offset),
  }, null, 2);
}
