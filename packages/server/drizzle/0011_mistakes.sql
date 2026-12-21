CREATE TABLE "mistake_recalls" (
	"id" uuid PRIMARY KEY NOT NULL,
	"mistake_id" uuid NOT NULL,
	"round" smallint NOT NULL,
	"step" text NOT NULL,
	"recalled" boolean NOT NULL,
	"answered_on" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mistake_recalls_step" CHECK ("mistake_recalls"."step" in ('recall-1', 'recall-2'))
);
--> statement-breakpoint
CREATE TABLE "mistakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"track_id" text NOT NULL,
	"chapter_id" text NOT NULL,
	"exercise_id" text NOT NULL,
	"from_session_id" uuid NOT NULL,
	"round" smallint DEFAULT 1 NOT NULL,
	"step" text NOT NULL,
	"missed_on" date NOT NULL,
	"due_on" date NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "mistakes_from_session_id_unique" UNIQUE("from_session_id"),
	CONSTRAINT "mistakes_step" CHECK ("mistakes"."step" in ('recall-1', 'recall-2', 'check')),
	CONSTRAINT "mistakes_round" CHECK ("mistakes"."round" >= 1)
);
--> statement-breakpoint
ALTER TABLE "practice_sessions" ADD COLUMN "mistake_id" uuid;--> statement-breakpoint
ALTER TABLE "mistake_recalls" ADD CONSTRAINT "mistake_recalls_mistake_id_mistakes_id_fk" FOREIGN KEY ("mistake_id") REFERENCES "public"."mistakes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mistakes" ADD CONSTRAINT "mistakes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mistakes" ADD CONSTRAINT "mistakes_from_session_id_practice_sessions_id_fk" FOREIGN KEY ("from_session_id") REFERENCES "public"."practice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mistake_recalls_mistake_idx" ON "mistake_recalls" USING btree ("mistake_id","round");--> statement-breakpoint
CREATE UNIQUE INDEX "mistakes_open_idx" ON "mistakes" USING btree ("user_id","track_id","exercise_id") WHERE "mistakes"."closed_at" is null;--> statement-breakpoint
CREATE INDEX "mistakes_user_idx" ON "mistakes" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "practice_sessions" ADD CONSTRAINT "practice_sessions_mistake_id_mistakes_id_fk" FOREIGN KEY ("mistake_id") REFERENCES "public"."mistakes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "practice_sessions_mistake_idx" ON "practice_sessions" USING btree ("mistake_id");