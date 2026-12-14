ALTER TABLE "transfer_checks" DROP CONSTRAINT "transfer_checks_check_session_id_practice_sessions_id_fk";
--> statement-breakpoint
ALTER TABLE "transfer_checks" ADD CONSTRAINT "transfer_checks_check_session_id_practice_sessions_id_fk" FOREIGN KEY ("check_session_id") REFERENCES "public"."practice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "accounts_provider_idx" ON "accounts" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "recall_reviews_card_idx" ON "recall_reviews" USING btree ("user_id","track_id","chapter_id","card_id","accepted_at");