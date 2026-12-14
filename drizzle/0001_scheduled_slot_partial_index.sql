DROP INDEX "articles_site_slot_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "articles_site_slot_uq" ON "articles" USING btree ("site_id","scheduled_at") WHERE status = 'scheduled';