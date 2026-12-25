import { z } from "zod";

/** 校正カテゴリ。表示名は CATEGORY_LABELS を参照 */
export const CATEGORIES = [
  "typo",
  "missing",
  "redundant",
  "grammar",
  "notation",
  "punctuation",
  "style",
  "character",
] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  typo: "誤字",
  missing: "脱字",
  redundant: "衍字",
  grammar: "文法",
  notation: "表記",
  punctuation: "記号",
  style: "表現",
  character: "キャラ",
};

export const SEVERITIES = ["error", "suggestion"] as const;
export type Severity = (typeof SEVERITIES)[number];

/** モデルが返す提案1件（StructuredOutput のスキーマ） */
export const SuggestionRawSchema = z.object({
  paragraphId: z.number().int().describe("提案対象の <p id> の値"),
  original: z.string().min(1).describe("その段落からの完全一致の引用。空にしない"),
  replacement: z.string().describe("original を置き換える文字列。削除なら空文字"),
  contextBefore: z
    .string()
    .describe("original の直前にある原文の数文字（同じ段落内に original が複数ある場合の識別用。無ければ空文字）"),
  category: z.enum(CATEGORIES),
  severity: z.enum(SEVERITIES),
  reason: z.string().describe("指摘理由（日本語、簡潔に）"),
});
export type SuggestionRaw = z.infer<typeof SuggestionRawSchema>;

export const ChunkResultSchema = z.object({
  suggestions: z.array(SuggestionRawSchema),
});
export type ChunkResult = z.infer<typeof ChunkResultSchema>;

/** 原文中の位置が確定した提案。start/end は送信された本文の UTF-16 インデックス */
export interface LocatedSuggestion {
  id: string;
  paragraphId: number;
  start: number;
  end: number;
  original: string;
  replacement: string;
  category: Category;
  severity: Severity;
  reason: string;
}

export type UnlocatedReason = "not_found" | "ambiguous" | "invalid_paragraph" | "client_mismatch";

export interface UnlocatedSuggestion {
  id: string;
  paragraphId: number;
  original: string;
  replacement: string;
  category: Category;
  severity: Severity;
  reason: string;
  why: UnlocatedReason;
}

export type NoticeLevel = "error" | "warning" | "info";

/** 記法チェックの通知（最終テキストには影響しない） */
export interface Notice {
  id: string;
  start: number;
  end: number;
  level: NoticeLevel;
  code: string;
  message: string;
}

// ---- 実行設定 ----

export const PROVIDERS = ["anthropic", "openai"] as const;
export type Provider = (typeof PROVIDERS)[number];

export const EFFORT_LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

export const RuntimeConfigSchema = z.object({
  provider: z.enum(PROVIDERS),
  model: z.string().min(1),
  effort: z.enum(EFFORT_LEVELS),
});
export type RuntimeConfig = z.infer<typeof RuntimeConfigSchema>;

// ---- 設定 ----

export const CharacterSchema = z.object({
  name: z.string().trim().min(1).max(100),
  reading: z.string().max(100).default(""),
  aliases: z.array(z.string().trim().min(1).max(100)).max(50).default([]),
  firstPerson: z.string().max(100).default(""),
  speech: z.string().max(1000).default(""),
  addressing: z.string().max(1000).default(""),
  notes: z.string().max(2000).default(""),
});
export type Character = z.infer<typeof CharacterSchema>;

export const WorkProfileSchema = z.object({
  id: z.string().min(1).max(64),
  title: z.string().trim().min(1).max(200),
  /** シード由来のプロファイルなら、そのシードID（「既定に戻す」に使う） */
  seedId: z.string().max(64).nullable().default(null),
  notes: z.string().max(5000).default(""),
  characters: z.array(CharacterSchema).max(200).default([]),
  glossary: z.string().max(20000).default(""),
});
export type WorkProfile = z.infer<typeof WorkProfileSchema>;

export const MarkupSettingsSchema = z.object({
  /** 既知の特殊タグ名。末尾が "/" の名前は閉じタグ不要のタグとして扱う */
  knownTags: z.array(z.string().trim().min(1).max(50)).max(200),
  /** 《name:引数》形式の引数付きタグを許可する */
  allowTagArgs: z.boolean(),
  /** 追加で保護する記法の正規表現（1要素1パターン） */
  extraProtectedPatterns: z.array(z.string().min(1).max(500)).max(50),
});
export type MarkupSettings = z.infer<typeof MarkupSettingsSchema>;

export const SettingsSchema = z.object({
  version: z.literal(1),
  proofreadingPrompt: z.string().trim().min(1).max(20000),
  works: z.array(WorkProfileSchema).max(50),
  activeWorkId: z.string().nullable(),
  markup: MarkupSettingsSchema,
  updatedAt: z.string(),
});
export type Settings = z.infer<typeof SettingsSchema>;

export interface SettingsResponse {
  settings: Settings;
  defaults: Settings;
  fixedRules: string;
  limits: { maxChars: number };
}

// ---- 校正API ----

export const ProofreadRequestSchema = z.object({
  text: z.string().min(1),
  workId: z.string().nullable(),
  range: z
    .object({ fromParagraph: z.number().int().min(0), toParagraph: z.number().int().min(0) })
    .optional(),
});
export type ProofreadRequest = z.infer<typeof ProofreadRequestSchema>;

export interface ChunkRef {
  chunkIndex: number;
  fromParagraph: number;
  toParagraph: number;
}

export type ProofreadEvent =
  | {
      type: "meta";
      chunks: ChunkRef[];
      paragraphCount: number;
      settingsUpdatedAt: string;
      workId: string | null;
      workTitle: string | null;
      model: string;
      effort?: EffortLevel;
      provider?: Provider;
    }
  | ({ type: "chunk_start" } & ChunkRef)
  | ({
      type: "chunk_result";
      suggestions: LocatedSuggestion[];
      unlocated: UnlocatedSuggestion[];
      dropped: { markup: number; protectedTerm: number; duplicate: number };
    } & ChunkRef)
  | ({ type: "chunk_error"; message: string; retryable: boolean } & ChunkRef)
  | { type: "done"; ok: boolean };
