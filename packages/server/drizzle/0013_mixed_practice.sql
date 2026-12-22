DROP INDEX "practice_sessions_open_idx";--> statement-breakpoint
ALTER TABLE "practice_sessions" ADD COLUMN "mixed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "practice_sessions_open_idx" ON "practice_sessions" USING btree ("user_id","track_id","exercise_id","mode","mixed") WHERE "practice_sessions"."finished_at" is null;--> statement-breakpoint
ALTER TABLE "practice_sessions" ADD CONSTRAINT "practice_sessions_mixed" CHECK (not "practice_sessions"."mixed" or "practice_sessions"."mode" = 'practice');