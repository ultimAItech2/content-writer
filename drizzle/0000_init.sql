CREATE TYPE "public"."article_status" AS ENUM('queued', 'writing', 'in_review', 'scheduled', 'published', 'rejected', 'failed');--> statement-breakpoint
CREATE TYPE "public"."calendar_status" AS ENUM('planned', 'in_progress', 'done', 'skipped');--> statement-breakpoint
CREATE TYPE "public"."job_kind" AS ENUM('generate', 'revise');--> statement-breakpoint
CREATE TYPE "public"."job_mode" AS ENUM('live', 'batch');--> statement-breakpoint
CREATE TYPE "public"."version_source" AS ENUM('ai', 'ai_revision', 'manual_edit');--> statement-breakpoint
CREATE TABLE "article_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"article_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"source" "version_source" NOT NULL,
	"feedback" text,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"meta_description" text NOT NULL,
	"excerpt" text NOT NULL,
	"tags" jsonb NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "articles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"calendar_entry_id" uuid,
	"status" "article_status" DEFAULT 'queued' NOT NULL,
	"job_kind" "job_kind" DEFAULT 'generate' NOT NULL,
	"job_mode" "job_mode" DEFAULT 'live' NOT NULL,
	"batch_id" text,
	"revision_notes" text,
	"title" text DEFAULT '' NOT NULL,
	"slug" text DEFAULT '' NOT NULL,
	"meta_description" text DEFAULT '' NOT NULL,
	"excerpt" text DEFAULT '' NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"body" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"scheduled_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"publish_attempts" integer DEFAULT 0 NOT NULL,
	"last_publish_attempt_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "calendar_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"topic" text NOT NULL,
	"keyword" text,
	"content_type" text,
	"notes" text,
	"status" "calendar_status" DEFAULT 'planned' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "generation_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL,
	"article_id" uuid,
	"kind" "job_kind" NOT NULL,
	"model" text NOT NULL,
	"batch" boolean DEFAULT false NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"cache_read_tokens" integer DEFAULT 0 NOT NULL,
	"cache_write_tokens" integer DEFAULT 0 NOT NULL,
	"cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"domain" text NOT NULL,
	"language" text DEFAULT 'en' NOT NULL,
	"audience" text DEFAULT '' NOT NULL,
	"style_guide" text DEFAULT '' NOT NULL,
	"examples" text DEFAULT '' NOT NULL,
	"default_word_count" integer DEFAULT 1200 NOT NULL,
	"article_path_prefix" text DEFAULT '/blog/' NOT NULL,
	"timezone" text DEFAULT 'Europe/Berlin' NOT NULL,
	"publish_days" jsonb DEFAULT '[1,3,5]'::jsonb NOT NULL,
	"publish_times" jsonb DEFAULT '["09:00"]'::jsonb NOT NULL,
	"auto_enabled" boolean DEFAULT false NOT NULL,
	"auto_run_time" text DEFAULT '06:00' NOT NULL,
	"buffer_size" integer DEFAULT 3 NOT NULL,
	"last_auto_run_date" text,
	"cms_endpoint" text DEFAULT '' NOT NULL,
	"cms_secret" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sites_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
ALTER TABLE "article_versions" ADD CONSTRAINT "article_versions_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "articles" ADD CONSTRAINT "articles_calendar_entry_id_calendar_entries_id_fk" FOREIGN KEY ("calendar_entry_id") REFERENCES "public"."calendar_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calendar_entries" ADD CONSTRAINT "calendar_entries_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_runs" ADD CONSTRAINT "generation_runs_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generation_runs" ADD CONSTRAINT "generation_runs_article_id_articles_id_fk" FOREIGN KEY ("article_id") REFERENCES "public"."articles"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "articles_status_idx" ON "articles" USING btree ("status");--> statement-breakpoint
CREATE INDEX "articles_site_status_idx" ON "articles" USING btree ("site_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "articles_site_slot_uq" ON "articles" USING btree ("site_id","scheduled_at");--> statement-breakpoint
CREATE INDEX "calendar_site_position_idx" ON "calendar_entries" USING btree ("site_id","position");