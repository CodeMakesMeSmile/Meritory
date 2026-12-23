CREATE TABLE "marks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"key" text NOT NULL,
	"points" smallint NOT NULL,
	"earned_at" timestamp with time zone NOT NULL,
	"review_id" uuid,
	"session_id" uuid,
	"run_id" uuid,
	"mistake_id" uuid,
	CONSTRAINT "marks_reason" CHECK ("marks"."reason" in ('recall-review', 'mistake-corrected', 'debrief', 'coding-revision', 'story', 'mock-loop')),
	CONSTRAINT "marks_points" CHECK ("marks"."points" > 0),
	CONSTRAINT "marks_review_evidence" CHECK (("marks"."reason" = 'recall-review') = ("marks"."review_id" is not null)),
	CONSTRAINT "marks_run_evidence" CHECK (("marks"."reason" = 'coding-revision') = ("marks"."run_id" is not null)),
	CONSTRAINT "marks_mistake_evidence" CHECK (("marks"."reason" = 'mistake-corrected') = ("marks"."mistake_id" is not null)),
	CONSTRAINT "marks_session_evidence" CHECK (("marks"."reason" in ('mistake-corrected', 'debrief', 'story')) = ("marks"."session_id" is not null))
);
--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_review_id_recall_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."recall_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_session_id_practice_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."practice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_run_id_practice_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."practice_runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_mistake_id_mistakes_id_fk" FOREIGN KEY ("mistake_id") REFERENCES "public"."mistakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "marks_key_idx" ON "marks" USING btree ("user_id","reason","key");--> statement-breakpoint
CREATE INDEX "marks_user_time_idx" ON "marks" USING btree ("user_id","earned_at");--> statement-breakpoint
CREATE INDEX "marks_review_idx" ON "marks" USING btree ("review_id");--> statement-breakpoint
CREATE INDEX "marks_session_idx" ON "marks" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "marks_run_idx" ON "marks" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "marks_mistake_idx" ON "marks" USING btree ("mistake_id");