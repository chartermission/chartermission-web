CREATE TABLE "chapter_cup_results" (
	"period_id" uuid NOT NULL,
	"chapter_id" uuid NOT NULL,
	"active_members" integer NOT NULL,
	"total_points" integer NOT NULL,
	"avg_points_x100" integer NOT NULL,
	"rank" integer NOT NULL,
	CONSTRAINT "chapter_cup_results_period_id_chapter_id_pk" PRIMARY KEY("period_id","chapter_id")
);
--> statement-breakpoint
CREATE TABLE "competition_periods" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"period_key" text NOT NULL,
	"start_day" date NOT NULL,
	"end_day" date NOT NULL,
	"status" text DEFAULT 'in_review' NOT NULL,
	"locked_at" timestamp with time zone,
	"review_until" timestamp with time zone,
	"published_at" timestamp with time zone,
	"published_by" uuid,
	"participants" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "competition_periods_kind_ck" CHECK ("competition_periods"."kind" in ('week','month')),
	CONSTRAINT "competition_periods_status_ck" CHECK ("competition_periods"."status" in ('in_review','published'))
);
--> statement-breakpoint
CREATE TABLE "competition_results" (
	"period_id" uuid NOT NULL,
	"board" text NOT NULL,
	"scope" text NOT NULL,
	"scope_id" text DEFAULT '' NOT NULL,
	"user_id" uuid NOT NULL,
	"rank" integer NOT NULL,
	"points" integer NOT NULL,
	"tier" text,
	CONSTRAINT "competition_results_period_id_board_scope_scope_id_user_id_pk" PRIMARY KEY("period_id","board","scope","scope_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "fair_play_flags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"period_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"detail" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"note" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "fair_play_flags_kind_ck" CHECK ("fair_play_flags"."kind" in ('spike','manual','unverified_winner','duplicate')),
	CONSTRAINT "fair_play_flags_status_ck" CHECK ("fair_play_flags"."status" in ('open','cleared','actioned'))
);
--> statement-breakpoint
CREATE TABLE "member_stats" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"total_points" integer DEFAULT 0 NOT NULL,
	"level_key" text DEFAULT 'newcomer' NOT NULL,
	"current_streak" integer DEFAULT 0 NOT NULL,
	"longest_streak" integer DEFAULT 0 NOT NULL,
	"last_active_day" date,
	"ambassador_invited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "point_appeals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"entry_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"statement" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"note" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "point_appeals_entry_id_unique" UNIQUE("entry_id"),
	CONSTRAINT "point_appeals_status_ck" CHECK ("point_appeals"."status" in ('pending','upheld','overturned'))
);
--> statement-breakpoint
CREATE TABLE "point_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"action" text NOT NULL,
	"board" text NOT NULL,
	"points" integer NOT NULL,
	"requested" integer NOT NULL,
	"capped" boolean DEFAULT false NOT NULL,
	"dedupe_key" text NOT NULL,
	"subject_type" text,
	"subject_id" text,
	"reason" text DEFAULT '' NOT NULL,
	"day" date NOT NULL,
	"chapter_id" uuid,
	"country_code" text,
	"reversal_of" uuid,
	"reversed_at" timestamp with time zone,
	"reversal_reason" text,
	"actor_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "point_entries_board_ck" CHECK ("point_entries"."board" in ('presence','contributors','referrers','learners'))
);
--> statement-breakpoint
CREATE TABLE "status_awards" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"label" text NOT NULL,
	"period_key" text,
	"chapter_id" uuid,
	"starts_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoke_reason" text,
	"granted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "status_awards_kind_ck" CHECK ("status_awards"."kind" in ('top_voice','chapter_top_voice','member_of_month','podium','tier_badge','gold_frame','gold_ring','search_highlight','chapter_cup'))
);
--> statement-breakpoint
ALTER TABLE "event_registrations" ADD COLUMN "attended_via" text;--> statement-breakpoint
ALTER TABLE "member_profiles" ADD COLUMN "home_chapter_id" uuid;--> statement-breakpoint
ALTER TABLE "member_profiles" ADD COLUMN "home_chapter_set_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "activated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "chapter_cup_results" ADD CONSTRAINT "chapter_cup_results_period_id_competition_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."competition_periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chapter_cup_results" ADD CONSTRAINT "chapter_cup_results_chapter_id_chapters_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."chapters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_periods" ADD CONSTRAINT "competition_periods_published_by_users_id_fk" FOREIGN KEY ("published_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_results" ADD CONSTRAINT "competition_results_period_id_competition_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."competition_periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competition_results" ADD CONSTRAINT "competition_results_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fair_play_flags" ADD CONSTRAINT "fair_play_flags_period_id_competition_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."competition_periods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fair_play_flags" ADD CONSTRAINT "fair_play_flags_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fair_play_flags" ADD CONSTRAINT "fair_play_flags_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_stats" ADD CONSTRAINT "member_stats_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_appeals" ADD CONSTRAINT "point_appeals_entry_id_point_entries_id_fk" FOREIGN KEY ("entry_id") REFERENCES "public"."point_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_appeals" ADD CONSTRAINT "point_appeals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_appeals" ADD CONSTRAINT "point_appeals_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_entries" ADD CONSTRAINT "point_entries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_entries" ADD CONSTRAINT "point_entries_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_awards" ADD CONSTRAINT "status_awards_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_awards" ADD CONSTRAINT "status_awards_chapter_id_chapters_id_fk" FOREIGN KEY ("chapter_id") REFERENCES "public"."chapters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_awards" ADD CONSTRAINT "status_awards_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "status_awards" ADD CONSTRAINT "status_awards_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "competition_periods_key_uq" ON "competition_periods" USING btree ("kind","period_key");--> statement-breakpoint
CREATE INDEX "competition_results_rank_idx" ON "competition_results" USING btree ("period_id","board","scope","scope_id","rank");--> statement-breakpoint
CREATE INDEX "competition_results_user_idx" ON "competition_results" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "fair_play_flags_period_idx" ON "fair_play_flags" USING btree ("period_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "fair_play_flags_auto_uq" ON "fair_play_flags" USING btree ("period_id","user_id","kind") WHERE "fair_play_flags"."kind" <> 'manual';--> statement-breakpoint
CREATE INDEX "point_appeals_status_idx" ON "point_appeals" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "point_entries_dedupe_uq" ON "point_entries" USING btree ("user_id","action","dedupe_key") WHERE "point_entries"."reversal_of" is null;--> statement-breakpoint
CREATE INDEX "point_entries_user_idx" ON "point_entries" USING btree ("user_id","created_at");--> statement-breakpoint
CREATE INDEX "point_entries_day_idx" ON "point_entries" USING btree ("day","board");--> statement-breakpoint
CREATE INDEX "point_entries_chapter_day_idx" ON "point_entries" USING btree ("chapter_id","day");--> statement-breakpoint
CREATE INDEX "point_entries_country_day_idx" ON "point_entries" USING btree ("country_code","day");--> statement-breakpoint
CREATE INDEX "point_entries_subject_idx" ON "point_entries" USING btree ("subject_type","subject_id");--> statement-breakpoint
CREATE INDEX "status_awards_user_idx" ON "status_awards" USING btree ("user_id","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "status_awards_once_uq" ON "status_awards" USING btree ("user_id","kind","period_key",coalesce("chapter_id"::text, '')) WHERE "status_awards"."revoked_at" is null and "status_awards"."period_key" is not null;--> statement-breakpoint
ALTER TABLE "member_profiles" ADD CONSTRAINT "member_profiles_home_chapter_id_chapters_id_fk" FOREIGN KEY ("home_chapter_id") REFERENCES "public"."chapters"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "member_profiles" mp SET "home_chapter_id" = f.chapter_id, "home_chapter_set_at" = now()
FROM (
  SELECT "follower_id", min("target_id")::uuid AS chapter_id
  FROM "follows" WHERE "target_type" = 'chapter'
  GROUP BY "follower_id" HAVING count(*) = 1
) f
WHERE mp."user_id" = f."follower_id" AND mp."home_chapter_id" IS NULL
  AND EXISTS (SELECT 1 FROM "chapters" c WHERE c."id" = f.chapter_id);
