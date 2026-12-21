ALTER TABLE "mistakes" ALTER COLUMN "exercise_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "mistakes" ALTER COLUMN "from_session_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "mistakes" ADD COLUMN "card_id" text;--> statement-breakpoint
ALTER TABLE "recall_cards" ADD COLUMN "misses_from" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "mistakes_open_card_idx" ON "mistakes" USING btree ("user_id","track_id","chapter_id","card_id") WHERE "mistakes"."closed_at" is null and "mistakes"."card_id" is not null;--> statement-breakpoint
ALTER TABLE "mistakes" ADD CONSTRAINT "mistakes_exercise_or_card" CHECK (("mistakes"."exercise_id" is null) <> ("mistakes"."card_id" is null));--> statement-breakpoint
ALTER TABLE "mistakes" ADD CONSTRAINT "mistakes_exercise_session" CHECK ("mistakes"."exercise_id" is null or "mistakes"."from_session_id" is not null);