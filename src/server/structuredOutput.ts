import { z } from "zod";

export function validateStructuredOutput<T>(value: unknown, schema: z.ZodType<T>): T {
  const result = schema.safeParse(value);
  if (!result.success) throw new Error(`モデルの出力形式が不正です: ${result.error.issues[0]?.message ?? ""}`);
  return result.data;
}

/** JSON 文字列の構文と結果スキーマを別々に検証する。 */
export function parseStructuredOutput<T>(text: string, schema: z.ZodType<T>): T {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("モデルの出力が JSON ではありません");
  }
  return validateStructuredOutput(value, schema);
}
