CREATE TABLE "stamps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"key" text NOT NULL,
	"track_id" text,
	"skill_id" text,
	"rank" text,
	"weeks" smallint,
	"earned_at" timestamp with time zone NOT NULL,
	CONSTRAINT "stamps_kind" CHECK ("stamps"."kind" in ('first-entry', 'first-mock-loop', 'retained', 'rank', 'on-record', 'back-on-record')),
	CONSTRAINT "stamps_rank" CHECK ("stamps"."rank" in ('checked', 'approved', 'signed-off')),
	CONSTRAINT "stamps_weeks" CHECK ("stamps"."weeks" > 0),
	CONSTRAINT "stamps_track_details" CHECK (("stamps"."kind" in ('retained', 'rank')) = ("stamps"."track_id" is not null)),
	CONSTRAINT "stamps_skill_details" CHECK (("stamps"."kind" = 'retained') = ("stamps"."skill_id" is not null)),
	CONSTRAINT "stamps_rank_details" CHECK (("stamps"."kind" = 'rank') = ("stamps"."rank" is not null)),
	CONSTRAINT "stamps_weeks_details" CHECK (("stamps"."kind" = 'on-record') = ("stamps"."weeks" is not null))
);
--> statement-breakpoint
ALTER TABLE "stamps" ADD CONSTRAINT "stamps_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "stamps_key_idx" ON "stamps" USING btree ("user_id","kind","key");