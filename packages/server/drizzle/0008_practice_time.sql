CREATE TABLE "practice_time" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"seconds" integer NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_time_seconds" CHECK ("practice_time"."seconds" between 1 and 86400)
);
--> statement-breakpoint
ALTER TABLE "practice_time" ADD CONSTRAINT "practice_time_session_id_practice_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."practice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_time" ADD CONSTRAINT "practice_time_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "practice_time_user_idx" ON "practice_time" USING btree ("user_id","saved_at");--> statement-breakpoint
CREATE INDEX "practice_time_session_idx" ON "practice_time" USING btree ("session_id");