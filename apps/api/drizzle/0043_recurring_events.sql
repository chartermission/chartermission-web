ALTER TABLE "events" ADD COLUMN "series_id" uuid;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "series_kind" text;--> statement-breakpoint
ALTER TABLE "events" ADD COLUMN "series_every_weeks" integer;--> statement-breakpoint
CREATE INDEX "events_series_idx" ON "events" USING btree ("series_id","starts_at") WHERE "events"."series_id" is not null;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_series_ck" CHECK (("events"."series_id" is null and "events"."series_kind" is null) or ("events"."series_id" is not null and "events"."series_kind" in ('weekly','dates')));