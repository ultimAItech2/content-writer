import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * One row per website. Everything that makes a site different lives here;
 * the writing engine, scheduler and publisher are shared.
 */
export const sites = pgTable("sites", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  domain: text("domain").notNull(),
  language: text("language").notNull().default("en"),

  // Writing profile
  audience: text("audience").notNull().default(""),
  styleGuide: text("style_guide").notNull().default(""),
  examples: text("examples").notNull().default(""),
  defaultWordCount: integer("default_word_count").notNull().default(1200),
  articlePathPrefix: text("article_path_prefix").notNull().default("/blog/"),

  // Publishing rhythm: slots are generated from these, in the site's timezone
  timezone: text("timezone").notNull().default("Europe/Berlin"),
  publishDays: jsonb("publish_days").$type<number[]>().notNull().default([1, 3, 5]), // ISO weekday 1=Mon … 7=Sun
  publishTimes: jsonb("publish_times").$type<string[]>().notNull().default(["09:00"]), // HH:mm

  // Automatic writing
  autoEnabled: boolean("auto_enabled").notNull().default(false),
  autoRunTime: text("auto_run_time").notNull().default("06:00"), // HH:mm, site timezone
  bufferSize: integer("buffer_size").notNull().default(3),
  lastAutoRunDate: text("last_auto_run_date"), // YYYY-MM-DD in site timezone

  // Connection to the site's own CMS
  cmsEndpoint: text("cms_endpoint").notNull().default(""),
  cmsSecret: text("cms_secret").notNull(),

  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const calendarStatus = pgEnum("calendar_status", ["planned", "in_progress", "done", "skipped"]);

/** The imported content calendar. `position` is the order topics are written in. */
export const calendarEntries = pgTable(
  "calendar_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    topic: text("topic").notNull(),
    keyword: text("keyword"),
    contentType: text("content_type"),
    notes: text("notes"),
    status: calendarStatus("status").notNull().default("planned"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("calendar_site_position_idx").on(t.siteId, t.position)],
);

/**
 * Article lifecycle:
 *   queued → writing → in_review → scheduled → published
 *   in_review → queued (job_kind = revise) → writing → in_review
 *   in_review → rejected;  any job failure → failed
 */
export const articleStatus = pgEnum("article_status", [
  "queued",
  "writing",
  "in_review",
  "scheduled",
  "published",
  "rejected",
  "failed",
]);
export const jobKind = pgEnum("job_kind", ["generate", "revise"]);
export const jobMode = pgEnum("job_mode", ["live", "batch"]);

export const articles = pgTable(
  "articles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    siteId: uuid("site_id")
      .notNull()
      .references(() => sites.id, { onDelete: "cascade" }),
    calendarEntryId: uuid("calendar_entry_id").references(() => calendarEntries.id, { onDelete: "set null" }),
    status: articleStatus("status").notNull().default("queued"),

    // Pending job (only meaningful while queued / writing)
    jobKind: jobKind("job_kind").notNull().default("generate"),
    jobMode: jobMode("job_mode").notNull().default("live"),
    batchId: text("batch_id"),
    revisionNotes: text("revision_notes"),

    // Current content
    title: text("title").notNull().default(""),
    slug: text("slug").notNull().default(""),
    metaDescription: text("meta_description").notNull().default(""),
    excerpt: text("excerpt").notNull().default(""),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    body: text("body").notNull().default(""),
    version: integer("version").notNull().default(0),

    // Scheduling and publishing
    scheduledAt: timestamp("scheduled_at", { withTimezone: true }),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    publishAttempts: integer("publish_attempts").notNull().default(0),
    lastPublishAttemptAt: timestamp("last_publish_attempt_at", { withTimezone: true }),

    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("articles_status_idx").on(t.status),
    index("articles_site_status_idx").on(t.siteId, t.status),
    // Two scheduled articles of one site can never share a slot. Published articles keep
    // their original slot time for reference but no longer occupy it.
    uniqueIndex("articles_site_slot_uq").on(t.siteId, t.scheduledAt).where(sql`status = 'scheduled'`),
  ],
);

export const versionSource = pgEnum("version_source", ["ai", "ai_revision", "manual_edit"]);

/** Every version of every article is kept, so edits and revisions can be compared. */
export const articleVersions = pgTable("article_versions", {
  id: uuid("id").primaryKey().defaultRandom(),
  articleId: uuid("article_id")
    .notNull()
    .references(() => articles.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  source: versionSource("source").notNull(),
  feedback: text("feedback"),
  title: text("title").notNull(),
  slug: text("slug").notNull(),
  metaDescription: text("meta_description").notNull(),
  excerpt: text("excerpt").notNull(),
  tags: jsonb("tags").$type<string[]>().notNull(),
  body: text("body").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One row per Claude call, for cost tracking per site. */
export const generationRuns = pgTable("generation_runs", {
  id: uuid("id").primaryKey().defaultRandom(),
  siteId: uuid("site_id")
    .notNull()
    .references(() => sites.id, { onDelete: "cascade" }),
  articleId: uuid("article_id").references(() => articles.id, { onDelete: "set null" }),
  kind: jobKind("kind").notNull(),
  model: text("model").notNull(),
  batch: boolean("batch").notNull().default(false),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
  cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
  costUsd: numeric("cost_usd", { precision: 10, scale: 4 }).notNull().default("0"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Site = typeof sites.$inferSelect;
export type CalendarEntry = typeof calendarEntries.$inferSelect;
export type Article = typeof articles.$inferSelect;
