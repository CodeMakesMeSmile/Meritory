CREATE TABLE "transfer_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"track_id" text NOT NULL,
	"chapter_id" text NOT NULL,
	"exercise_id" text NOT NULL,
	"from_session_id" uuid NOT NULL,
	"due_on" date NOT NULL,
	"check_session_id" uuid,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "transfer_checks_from_session_id_unique" UNIQUE("from_session_id"),
	CONSTRAINT "transfer_checks_check_session_id_unique" UNIQUE("check_session_id"),
	CONSTRAINT "transfer_checks_done_has_session" CHECK ("transfer_checks"."done_at" is null or "transfer_checks"."check_session_id" is not null)
);
--> statement-breakpoint
ALTER TABLE "transfer_checks" ADD CONSTRAINT "transfer_checks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_checks" ADD CONSTRAINT "transfer_checks_from_session_id_practice_sessions_id_fk" FOREIGN KEY ("from_session_id") REFERENCES "public"."practice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transfer_checks" ADD CONSTRAINT "transfer_checks_check_session_id_practice_sessions_id_fk" FOREIGN KEY ("check_session_id") REFERENCES "public"."practice_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "transfer_checks_open_idx" ON "transfer_checks" USING btree ("user_id","track_id","exercise_id") WHERE "transfer_checks"."done_at" is null;