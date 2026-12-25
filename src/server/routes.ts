import { randomUUID } from "node:crypto";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { ContinuationRequestSchema, ContinuationResultSchema, isInsertionBoundary, type ContinuationEvent } from "../shared/continuation";
import { analyzeMarkup } from "../shared/hameln";
import { chunkBlocks, isBlankBlock, splitBlocks, type Chunk } from "../shared/paragraphs";
import { ProofreadRequestSchema, type ChunkRef, type ProofreadEvent, type RuntimeConfig, type SettingsResponse } from "../shared/schema";
import { protectedTerms } from "../shared/terms";
import type { AppConfig } from "./config";
import { buildContinuationPrompt, CONTINUATION_SYSTEM_PROMPT } from "./continuation";
import { filterSuggestions } from "./filters";
import { locateSuggestions } from "./locate";
import { runPool, sleep } from "./pool";
import { buildUserPrompt, composeSystemPrompt, FIXED_RULES } from "./prompt";
import { ChunkError, proofreadChunk, runStructuredQuery, type QueryFn } from "./proofreader";
import { defaultSettings, type SettingsStore } from "./settingsStore";
import type { Provider } from "./providerConfig";

export interface AppDeps {
  provider?: Provider;
  config: AppConfig;
  store: SettingsStore;
  /** モデル呼び出し用の空作業ディレクトリ */
  cwd: string;
  queryFn?: QueryFn;
  retryDelayMs?: number;
  log?: (line: string) => void;
}

export function createApp(deps: AppDeps): Hono {
  const { config, store } = deps;
  const provider: Provider = deps.provider ?? "anthropic";
  const log = deps.log ?? ((line: string) => console.log(line));
  const retryDelayMs = deps.retryDelayMs ?? 3000;
  const app = new Hono();

  app.get("/api/config", (c) => {
    const body: RuntimeConfig = {
      provider,
      model: config.model,
      effort: config.effort,
    };
    return c.json(body);
  });

  app.get("/api/settings", async (c) => {
    const settings = await store.load();
    const body: SettingsResponse = {
      settings,
      defaults: defaultSettings(),
      fixedRules: FIXED_RULES,
      limits: { maxChars: config.maxChars },
    };
    return c.json(body);
  });

  app.put("/api/settings", async (c) => {
    const body = await c.req.json().catch(() => null);
    const result = await store.save(body);
    if (!result.ok) return c.json({ errors: result.errors }, 400);
    return c.json({ settings: result.settings });
  });

  app.post("/api/continuation", async (c) => {
    const parsed = ContinuationRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "続きの提案に必要な入力を確認してください" }, 400);
    const request = parsed.data;
    if (request.text.length > config.maxChars) {
      return c.json({ error: `本文が長すぎます（上限 ${config.maxChars} 字）` }, 400);
    }
    if (request.mode === "cursor" && !isInsertionBoundary(request.text, request.cursor)) {
      return c.json({ error: "挿入位置が不正です。本文中の挿入位置を選び直してください" }, 400);
    }

    const settings = await store.load();
    const work = settings.works.find((w) => w.id === request.workId) ?? null;
    if (request.workId !== null && !work) return c.json({ error: "選択した作品が見つかりません" }, 400);

    return streamSSE(c, async (stream) => {
      const controller = new AbortController();
      stream.onAbort(() => controller.abort());
      const send = (event: ContinuationEvent) => stream.writeSSE({ event: event.type, data: JSON.stringify(event) });
      try {
        const { candidates } = await runStructuredQuery({
          provider: deps.provider,
          userPrompt: buildContinuationPrompt(request, work),
          systemPrompt: CONTINUATION_SYSTEM_PROMPT,
          model: config.model,
          effort: config.effort,
          cwd: deps.cwd,
          signal: controller.signal,
          queryFn: deps.queryFn,
        }, ContinuationResultSchema, "続きの提案");
        if (!controller.signal.aborted) await send({ type: "result", candidates });
      } catch (error) {
        if (controller.signal.aborted) return;
        const message = error instanceof ChunkError ? error.message : "候補の生成中にエラーが発生しました";
        await send({ type: "error", message });
      }
    });
  });

  app.post("/api/proofread", async (c) => {
    const parsed = ProofreadRequestSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: "リクエストが不正です" }, 400);
    const { text, workId, range } = parsed.data;
    if (text.length > config.maxChars) {
      return c.json({ error: `本文が長すぎます（${text.length}字 / 上限${config.maxChars}字）` }, 400);
    }

    // 設定はリクエスト開始時点のものを使う（校正中に保存されても完走まで変えない）
    const settings = await store.load();
    const work = workId === null ? null : (settings.works.find((w) => w.id === workId) ?? null);
    if (workId !== null && !work) return c.json({ error: `作品が見つかりません: ${workId}` }, 400);

    const { tokens } = analyzeMarkup(text, settings.markup);
    const blocks = splitBlocks(text, config.chunkChars, tokens);
    let chunks: Chunk[];
    if (range) {
      if (range.fromParagraph > range.toParagraph || range.toParagraph >= blocks.length) {
        return c.json({ error: "再試行の範囲が不正です" }, 400);
      }
      chunks = chunkBlocks(blocks.slice(range.fromParagraph, range.toParagraph + 1), config.chunkChars);
    } else {
      chunks = chunkBlocks(blocks, config.chunkChars);
    }
    const systemPrompt = composeSystemPrompt(settings.proofreadingPrompt);
    const terms = protectedTerms(work);

    return streamSSE(c, async (stream) => {
      const controller = new AbortController();
      stream.onAbort(() => controller.abort());
      const send = (ev: ProofreadEvent) => stream.writeSSE({ event: ev.type, data: JSON.stringify(ev) });
      const refOf = (chunk: Chunk): ChunkRef => ({
        chunkIndex: chunk.index,
        fromParagraph: chunk.fromBlock,
        toParagraph: chunk.toBlock,
      });

      await send({
        type: "meta",
        chunks: chunks.map(refOf),
        paragraphCount: blocks.length,
        settingsUpdatedAt: settings.updatedAt,
        workId: work?.id ?? null,
        workTitle: work?.title ?? null,
        model: config.model,
        effort: config.effort,
        provider,
      });

      let ok = true;
      let authLogged = false;
      await runPool(
        chunks,
        config.concurrency,
        async (chunk) => {
          const ref = refOf(chunk);
          const chunkBlockList = blocks.slice(chunk.fromBlock, chunk.toBlock + 1);
          if (chunkBlockList.every((b) => isBlankBlock(text, b))) {
            await send({ type: "chunk_result", ...ref, suggestions: [], unlocated: [], dropped: { markup: 0, protectedTerm: 0, duplicate: 0 } });
            return;
          }
          await send({ type: "chunk_start", ...ref });
          const userPrompt = buildUserPrompt(text, chunkBlockList, work);
          for (let attempt = 0; ; attempt++) {
            const started = Date.now();
            try {
              const result = await proofreadChunk({
                provider: deps.provider,
                userPrompt,
                systemPrompt,
                model: config.model,
                effort: config.effort,
                cwd: deps.cwd,
                signal: controller.signal,
                queryFn: deps.queryFn,
                onInit: (init) => {
                  if (!authLogged) {
                    authLogged = true;
                    log(`[proofread] apiKeySource=${init.apiKeySource} model=${init.model} tools=${init.tools.join(",")}`);
                  }
                },
              });
              const loc = locateSuggestions(text, blocks, chunk, result.suggestions, randomUUID);
              const filtered = filterSuggestions(text, loc.located, tokens, terms);
              log(
                `[proofread] chunk ${chunk.index} (p${chunk.fromBlock}-${chunk.toBlock}) ${Date.now() - started}ms ` +
                  `raw=${result.suggestions.length} kept=${filtered.kept.length} unlocated=${loc.unlocated.length} ` +
                  `dropMarkup=${filtered.droppedMarkup} dropProtected=${filtered.droppedProtected} dup=${loc.duplicates}`,
              );
              await send({
                type: "chunk_result",
                ...ref,
                suggestions: filtered.kept,
                unlocated: loc.unlocated,
                dropped: { markup: filtered.droppedMarkup, protectedTerm: filtered.droppedProtected, duplicate: loc.duplicates },
              });
              return;
            } catch (e) {
              const err = e instanceof ChunkError ? e : new ChunkError(String(e), true);
              if (controller.signal.aborted) return;
              if (err.retryable && attempt === 0) {
                log(`[proofread] chunk ${chunk.index} 失敗のため再試行: ${err.message}`);
                await sleep(retryDelayMs, controller.signal);
                continue;
              }
              ok = false;
              log(`[proofread] chunk ${chunk.index} 失敗: ${err.message}`);
              await send({ type: "chunk_error", ...ref, message: err.message, retryable: err.retryable });
              return;
            }
          }
        },
        controller.signal,
      );
      if (!controller.signal.aborted) await send({ type: "done", ok });
    });
  });

  return app;
}
