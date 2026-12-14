import { and, asc, eq, inArray, isNotNull, lte, max, ne, sql } from "drizzle-orm";
import { db } from "@/db";
import { articles, articleVersions, calendarEntries, sites, type Article, type Site } from "@/db/schema";
import { parseCalendarCsv } from "./csv";
import { MAX_PUBLISH_ATTEMPTS, publishRetryDelayMs, pushToSite } from "./publish";
import { localNow, nextOpenSlot } from "./slots";

export class UserError extends Error {}

/** Statuses that count as "in the pipeline": written or being written, not live yet. */
export const PIPELINE_STATUSES = ["queued", "writing", "in_review", "scheduled"] as const;

// ---------------------------------------------------------------- calendar

export async function importCalendar(siteId: string, csv: string): Promise<number> {
  const rows = parseCalendarCsv(csv);
  if (!rows.length) throw new UserError("No rows found. The CSV needs a header row with at least a 'topic' column.");
  const [{ last }] = await db
    .select({ last: max(calendarEntries.position) })
    .from(calendarEntries)
    .where(eq(calendarEntries.siteId, siteId));
  const start = (last ?? 0) + 1;
  await db.insert(calendarEntries).values(rows.map((r, i) => ({ siteId, position: start + i, ...r })));
  return rows.length;
}

/** Take the next `count` planned topics (in calendar order) and queue them for writing. */
export async function queueFromCalendar(siteId: string, count: number, mode: "live" | "batch"): Promise<number> {
  if (count <= 0) return 0;
  return db.transaction(async (tx) => {
    const next = await tx
      .select()
      .from(calendarEntries)
      .where(and(eq(calendarEntries.siteId, siteId), eq(calendarEntries.status, "planned")))
      .orderBy(asc(calendarEntries.position))
      .limit(count)
      .for("update", { skipLocked: true });
    if (!next.length) return 0;
    await tx
      .update(calendarEntries)
      .set({ status: "in_progress" })
      .where(inArray(calendarEntries.id, next.map((e) => e.id)));
    await tx.insert(articles).values(
      next.map((e) => ({ siteId, calendarEntryId: e.id, title: e.topic, jobKind: "generate" as const, jobMode: mode })),
    );
    return next.length;
  });
}

export async function skipCalendarEntry(entryId: string) {
  await db
    .update(calendarEntries)
    .set({ status: "skipped" })
    .where(and(eq(calendarEntries.id, entryId), eq(calendarEntries.status, "planned")));
}

export async function restoreCalendarEntry(entryId: string) {
  await db
    .update(calendarEntries)
    .set({ status: "planned" })
    .where(and(eq(calendarEntries.id, entryId), eq(calendarEntries.status, "skipped")));
}

// ---------------------------------------------------------------- review

async function getArticle(id: string): Promise<Article> {
  const a = await db.query.articles.findFirst({ where: eq(articles.id, id) });
  if (!a) throw new UserError("Article not found.");
  return a;
}

export interface EditableFields {
  title: string;
  slug: string;
  metaDescription: string;
  excerpt: string;
  tags: string[];
  body: string;
}

/** Save your own edits as a new version (only if something changed). */
export async function saveEdits(id: string, fields: EditableFields): Promise<boolean> {
  const a = await getArticle(id);
  if (!["in_review", "scheduled"].includes(a.status)) throw new UserError("Only articles in review or scheduled can be edited.");
  const changed =
    a.title !== fields.title ||
    a.slug !== fields.slug ||
    a.metaDescription !== fields.metaDescription ||
    a.excerpt !== fields.excerpt ||
    a.body !== fields.body ||
    JSON.stringify(a.tags) !== JSON.stringify(fields.tags);
  if (!changed) return false;
  const version = a.version + 1;
  await db.transaction(async (tx) => {
    await tx.update(articles).set({ ...fields, version, updatedAt: new Date() }).where(eq(articles.id, id));
    await tx.insert(articleVersions).values({ articleId: id, version, source: "manual_edit", ...fields });
  });
  return true;
}

/** Approve: the article takes the earliest free publishing slot of its site. */
export async function approve(id: string): Promise<Date> {
  return db.transaction(async (tx) => {
    const [a] = await tx.select().from(articles).where(eq(articles.id, id)).for("update");
    if (!a) throw new UserError("Article not found.");
    if (a.status !== "in_review") throw new UserError("Only articles in review can be approved.");
    // Lock the site row so two approvals can't grab the same slot.
    const [site] = await tx.select().from(sites).where(eq(sites.id, a.siteId)).for("update");
    const taken = await tx
      .select({ at: articles.scheduledAt })
      .from(articles)
      .where(and(eq(articles.siteId, a.siteId), eq(articles.status, "scheduled"), isNotNull(articles.scheduledAt)));
    const slot = nextOpenSlot(site, taken.map((t) => t.at!));
    if (!slot) throw new UserError("This site has no publishing slots. Set publishing days and times first.");
    await tx
      .update(articles)
      .set({ status: "scheduled", scheduledAt: slot, publishAttempts: 0, lastError: null, updatedAt: new Date() })
      .where(eq(articles.id, id));
    return slot;
  });
}

export async function requestChanges(id: string, notes: string) {
  if (!notes.trim()) throw new UserError("Write what should change.");
  const a = await getArticle(id);
  if (a.status !== "in_review") throw new UserError("Only articles in review can be revised.");
  await db
    .update(articles)
    .set({ status: "queued", jobKind: "revise", jobMode: "live", revisionNotes: notes.trim(), lastError: null, updatedAt: new Date() })
    .where(eq(articles.id, id));
}

/** Reject an article. Its topic either goes back to the calendar (to be rewritten) or is skipped. */
export async function reject(id: string, returnTopic: boolean) {
  const a = await getArticle(id);
  if (!["in_review", "failed", "scheduled"].includes(a.status)) throw new UserError("This article can't be rejected now.");
  await db.transaction(async (tx) => {
    await tx
      .update(articles)
      .set({ status: "rejected", scheduledAt: null, updatedAt: new Date() })
      .where(eq(articles.id, id));
    if (a.calendarEntryId) {
      await tx
        .update(calendarEntries)
        .set({ status: returnTopic ? "planned" : "skipped" })
        .where(eq(calendarEntries.id, a.calendarEntryId));
    }
  });
}

// ---------------------------------------------------------------- scheduling

export async function reschedule(id: string, at: Date) {
  const a = await getArticle(id);
  if (a.status !== "scheduled") throw new UserError("Only scheduled articles can be moved.");
  if (at.getTime() < Date.now()) throw new UserError("Pick a time in the future.");
  const clash = await db.query.articles.findFirst({
    where: and(eq(articles.siteId, a.siteId), eq(articles.status, "scheduled"), eq(articles.scheduledAt, at), ne(articles.id, id)),
  });
  if (clash) throw new UserError(`That slot is taken by "${clash.title}".`);
  await db.update(articles).set({ scheduledAt: at, updatedAt: new Date() }).where(eq(articles.id, id));
}

export async function unschedule(id: string) {
  await db
    .update(articles)
    .set({ status: "in_review", scheduledAt: null, updatedAt: new Date() })
    .where(and(eq(articles.id, id), eq(articles.status, "scheduled")));
}

/** Retry something that failed: generation is re-queued, publishing is re-attempted. */
export async function retry(id: string) {
  const a = await getArticle(id);
  if (a.status !== "failed") throw new UserError("Only failed articles can be retried.");
  if (a.scheduledAt) {
    await db
      .update(articles)
      .set({ status: "scheduled", publishAttempts: 0, lastPublishAttemptAt: null, updatedAt: new Date() })
      .where(eq(articles.id, id));
  } else {
    await db
      .update(articles)
      .set({ status: "queued", jobKind: "generate", jobMode: "live", updatedAt: new Date() })
      .where(eq(articles.id, id));
  }
}

// ---------------------------------------------------------------- publishing

export async function publishOne(a: Article, site: Site): Promise<boolean> {
  const now = new Date();
  try {
    await pushToSite(site, a, now);
    await db.transaction(async (tx) => {
      await tx
        .update(articles)
        .set({ status: "published", publishedAt: now, lastError: null, lastPublishAttemptAt: now, updatedAt: now })
        .where(eq(articles.id, a.id));
      if (a.calendarEntryId) {
        await tx.update(calendarEntries).set({ status: "done" }).where(eq(calendarEntries.id, a.calendarEntryId));
      }
    });
    console.log(`[publish] "${a.title}" → ${site.domain}`);
    return true;
  } catch (err) {
    const attempts = a.publishAttempts + 1;
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[publish] "${a.title}" attempt ${attempts} failed: ${message}`);
    await db
      .update(articles)
      .set({
        publishAttempts: attempts,
        lastPublishAttemptAt: now,
        lastError: `Publishing failed (attempt ${attempts}): ${message}`,
        status: attempts >= MAX_PUBLISH_ATTEMPTS ? "failed" : "scheduled",
        updatedAt: now,
      })
      .where(eq(articles.id, a.id));
    return false;
  }
}

/** Publish now, from the dashboard. */
export async function publishNow(id: string): Promise<boolean> {
  const a = await getArticle(id);
  if (a.status !== "scheduled" && a.status !== "in_review") throw new UserError("This article can't be published now.");
  const site = (await db.query.sites.findFirst({ where: eq(sites.id, a.siteId) }))!;
  return publishOne(a, site);
}

/** Publish every scheduled article whose slot has arrived (respecting retry back-off). */
export async function publishDue(): Promise<void> {
  const due = await db.query.articles.findMany({
    where: and(eq(articles.status, "scheduled"), lte(articles.scheduledAt, new Date())),
  });
  for (const a of due) {
    if (a.lastPublishAttemptAt && a.publishAttempts > 0) {
      const wait = publishRetryDelayMs(a.publishAttempts);
      if (Date.now() - a.lastPublishAttemptAt.getTime() < wait) continue;
    }
    const site = await db.query.sites.findFirst({ where: eq(sites.id, a.siteId) });
    if (site) await publishOne(a, site);
  }
}

// ---------------------------------------------------------------- automatic writing

/**
 * Once a day, at each site's run time, top up its pipeline to `bufferSize` articles
 * (queued + writing + in review + scheduled). Uses the Batch API: half price,
 * articles land in the review queue within about an hour.
 */
export async function runAutomaticWriting(): Promise<void> {
  const autoSites = await db.query.sites.findMany({ where: eq(sites.autoEnabled, true) });
  for (const site of autoSites) {
    const { date, time } = localNow(site.timezone);
    if (site.lastAutoRunDate === date || time < site.autoRunTime) continue;

    const [{ count }] = await db
      .select({ count: sql<number>`count(*)::int` })
      .from(articles)
      .where(and(eq(articles.siteId, site.id), inArray(articles.status, [...PIPELINE_STATUSES])));
    const need = Math.max(0, site.bufferSize - count);
    const queued = await queueFromCalendar(site.id, need, "batch");
    await db.update(sites).set({ lastAutoRunDate: date }).where(eq(sites.id, site.id));
    console.log(`[auto] ${site.name}: pipeline ${count}/${site.bufferSize}, queued ${queued}`);
  }
}
