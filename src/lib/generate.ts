import type Anthropic from "@anthropic-ai/sdk";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { articles, articleVersions, calendarEntries, generationRuns, sites, type Article, type Site } from "@/db/schema";
import {
  ARTICLE_JSON_SCHEMA,
  EFFORT,
  FALLBACK_BETA,
  GenerationError,
  MAX_TOKENS,
  MOCK,
  MODEL,
  claude,
  costUsd,
  mockArticle,
  parseArticleMessage,
  type ArticleOutput,
  type UsageLike,
} from "./claude";
import { buildGenerateMessage, buildReviseMessage, buildSystemPrompt, type SiteArticleRef } from "./prompts";

interface JobContext {
  article: Article;
  site: Site;
  entry: typeof calendarEntries.$inferSelect | null;
  refs: SiteArticleRef[];
}

async function loadContext(articleId: string): Promise<JobContext> {
  const article = await db.query.articles.findFirst({ where: eq(articles.id, articleId) });
  if (!article) throw new Error(`Article ${articleId} not found`);
  const site = await db.query.sites.findFirst({ where: eq(sites.id, article.siteId) });
  if (!site) throw new Error(`Site ${article.siteId} not found`);
  const entry = article.calendarEntryId
    ? ((await db.query.calendarEntries.findFirst({ where: eq(calendarEntries.id, article.calendarEntryId) })) ?? null)
    : null;
  const refs = await db
    .select({ title: articles.title, slug: articles.slug, status: articles.status })
    .from(articles)
    .where(
      and(
        eq(articles.siteId, site.id),
        ne(articles.id, article.id),
        inArray(articles.status, ["published", "scheduled", "in_review"]),
        ne(articles.title, ""),
      ),
    )
    .orderBy(desc(articles.createdAt))
    .limit(150);
  return { article, site, entry, refs };
}

function buildRequest(ctx: JobContext) {
  const userText =
    ctx.article.jobKind === "revise"
      ? buildReviseMessage(ctx.site, ctx.entry, ctx.article, ctx.article.revisionNotes ?? "", ctx.refs)
      : buildGenerateMessage(ctx.site, ctx.entry, ctx.refs);
  return {
    model: MODEL,
    max_tokens: MAX_TOKENS,
    output_config: {
      effort: EFFORT,
      format: { type: "json_schema" as const, schema: ARTICLE_JSON_SCHEMA as unknown as Record<string, unknown> },
    },
    // The site profile is identical for every article of a site → cache it.
    system: [{ type: "text" as const, text: buildSystemPrompt(ctx.site), cache_control: { type: "ephemeral" as const } }],
    messages: [{ role: "user" as const, content: userText }],
  };
}

function cleanSlug(raw: string): string {
  return (
    raw
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "article"
  );
}

/** Store a finished generation or revision and move the article into review. */
async function saveResult(
  ctx: JobContext,
  output: ArticleOutput,
  run: { model: string; usage: UsageLike; batch: boolean },
) {
  const { article, site } = ctx;
  await db.transaction(async (tx) => {
    // Keep slugs unique within a site.
    const base = cleanSlug(output.slug || output.title);
    const taken = new Set(
      (
        await tx
          .select({ slug: articles.slug })
          .from(articles)
          .where(and(eq(articles.siteId, site.id), ne(articles.id, article.id), sql`${articles.slug} like ${base + "%"}`))
      ).map((r) => r.slug),
    );
    let slug = base;
    for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;

    const version = article.version + 1;
    const fields = {
      title: output.title.trim(),
      slug,
      metaDescription: output.metaDescription.trim(),
      excerpt: output.excerpt.trim(),
      tags: output.tags.map((t) => t.trim()).filter(Boolean),
      body: output.body.trim(),
    };
    await tx
      .update(articles)
      .set({ ...fields, version, status: "in_review", batchId: null, lastError: null, updatedAt: new Date() })
      .where(eq(articles.id, article.id));
    await tx.insert(articleVersions).values({
      articleId: article.id,
      version,
      source: article.jobKind === "revise" ? "ai_revision" : "ai",
      feedback: article.jobKind === "revise" ? article.revisionNotes : null,
      ...fields,
    });
    await tx.insert(generationRuns).values({
      siteId: site.id,
      articleId: article.id,
      kind: article.jobKind,
      model: run.model,
      batch: run.batch,
      inputTokens: run.usage.input_tokens,
      outputTokens: run.usage.output_tokens,
      cacheReadTokens: run.usage.cache_read_input_tokens ?? 0,
      cacheWriteTokens: run.usage.cache_creation_input_tokens ?? 0,
      costUsd: costUsd(run.model, run.usage, run.batch).toFixed(4),
    });
  });
}

/** A job failed. A revision falls back to the previous version in review; a first draft is marked failed. */
async function markFailed(article: Article, message: string) {
  const hasContent = article.version > 0;
  await db
    .update(articles)
    .set({
      status: hasContent ? "in_review" : "failed",
      batchId: null,
      lastError: message,
      updatedAt: new Date(),
    })
    .where(eq(articles.id, article.id));
}

/** Move a failed batch item to the live queue, where refusals get a server-side fallback. */
async function requeueLive(articleId: string, reason: string) {
  await db
    .update(articles)
    .set({ status: "queued", jobMode: "live", batchId: null, lastError: reason, updatedAt: new Date() })
    .where(eq(articles.id, articleId));
}

// ---------------------------------------------------------------- live jobs

/** Atomically claim up to `limit` queued live jobs so two workers never run the same one. */
export async function claimLiveJobs(limit: number): Promise<string[]> {
  if (limit <= 0) return [];
  const res = await db.execute<{ id: string }>(sql`
    update articles set status = 'writing', updated_at = now()
    where id in (
      select id from articles
      where status = 'queued' and job_mode = 'live'
      order by created_at
      limit ${limit}
      for update skip locked
    )
    returning id`);
  return res.rows.map((r) => r.id);
}

export async function runLiveJob(articleId: string): Promise<void> {
  const ctx = await loadContext(articleId);
  try {
    if (MOCK) {
      await new Promise((r) => setTimeout(r, 1500));
      const output = mockArticle(ctx.entry?.topic ?? ctx.article.title ?? "Untitled", ctx.article.revisionNotes);
      await saveResult(ctx, output, { model: "mock", usage: { input_tokens: 0, output_tokens: 0 }, batch: false });
      return;
    }
    const stream = claude().beta.messages.stream({
      ...buildRequest(ctx),
      betas: [FALLBACK_BETA],
      fallbacks: "default",
    });
    const msg = await stream.finalMessage();
    const output = parseArticleMessage(msg);
    await saveResult(ctx, output, { model: msg.model, usage: msg.usage, batch: false });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[live] ${articleId} failed:`, message);
    await markFailed(ctx.article, message);
  }
}

// ---------------------------------------------------------------- batch jobs

/** Send all queued batch jobs to the Message Batches API (50% cheaper, results usually within an hour). */
export async function submitQueuedBatch(): Promise<number> {
  const queued = await db.query.articles.findMany({
    where: and(eq(articles.status, "queued"), eq(articles.jobMode, "batch")),
    limit: 500,
  });
  if (!queued.length) return 0;

  if (MOCK) {
    const batchId = `mock_${Date.now()}`;
    await db
      .update(articles)
      .set({ status: "writing", batchId, updatedAt: new Date() })
      .where(inArray(articles.id, queued.map((a) => a.id)));
    return queued.length;
  }

  const requests: Anthropic.Messages.Batches.BatchCreateParams.Request[] = [];
  for (const a of queued) {
    const ctx = await loadContext(a.id);
    requests.push({ custom_id: a.id, params: buildRequest(ctx) });
  }
  const batch = await claude().messages.batches.create({ requests });
  await db
    .update(articles)
    .set({ status: "writing", batchId: batch.id, updatedAt: new Date() })
    .where(inArray(articles.id, queued.map((a) => a.id)));
  console.log(`[batch] submitted ${requests.length} request(s) as ${batch.id}`);
  return requests.length;
}

/** Check open batches and store finished results. */
export async function collectBatches(): Promise<void> {
  const open = await db
    .selectDistinct({ batchId: articles.batchId })
    .from(articles)
    .where(and(eq(articles.status, "writing"), sql`${articles.batchId} is not null`));

  for (const { batchId } of open) {
    if (!batchId) continue;
    const pending = await db.query.articles.findMany({
      where: and(eq(articles.batchId, batchId), eq(articles.status, "writing")),
    });
    const pendingIds = new Set(pending.map((a) => a.id));

    if (batchId.startsWith("mock_")) {
      for (const a of pending) {
        const ctx = await loadContext(a.id);
        await saveResult(ctx, mockArticle(ctx.entry?.topic ?? "Untitled", a.revisionNotes), {
          model: "mock",
          usage: { input_tokens: 0, output_tokens: 0 },
          batch: true,
        });
      }
      continue;
    }

    const batch = await claude().messages.batches.retrieve(batchId);
    if (batch.processing_status !== "ended") continue;

    for await (const item of await claude().messages.batches.results(batchId)) {
      if (!pendingIds.has(item.custom_id)) continue;
      pendingIds.delete(item.custom_id);
      const ctx = await loadContext(item.custom_id);
      const r = item.result;
      if (r.type === "succeeded") {
        try {
          const output = parseArticleMessage(r.message);
          await saveResult(ctx, output, { model: r.message.model, usage: r.message.usage, batch: true });
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          if (err instanceof GenerationError && err.retryable) await requeueLive(ctx.article.id, `Batch: ${message} Retrying live.`);
          else await markFailed(ctx.article, message);
        }
      } else if (r.type === "errored" && r.error.error.type === "invalid_request_error") {
        await markFailed(ctx.article, `Batch request was invalid: ${r.error.error.message}`);
      } else {
        await requeueLive(ctx.article.id, `Batch result was "${r.type}". Retrying live.`);
      }
    }
    // Anything the batch didn't return a result for goes back to the live queue.
    for (const id of pendingIds) await requeueLive(id, "Batch returned no result. Retrying live.");
  }
}

/** After a worker restart, live jobs that were mid-flight are put back in the queue. */
export async function recoverInterruptedLiveJobs(): Promise<void> {
  await db
    .update(articles)
    .set({ status: "queued", updatedAt: new Date() })
    .where(and(eq(articles.status, "writing"), eq(articles.jobMode, "live"), sql`${articles.batchId} is null`));
}
