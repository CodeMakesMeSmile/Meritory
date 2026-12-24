CREATE TABLE "practice_emails" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"weekly_summary" boolean DEFAULT false NOT NULL,
	"reminder_day" text,
	"summary_sent_for" date,
	"reminder_sent_for" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_emails_reminder_day" CHECK ("practice_emails"."reminder_day" in ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')),
	CONSTRAINT "practice_emails_summary_monday" CHECK (extract(isodow from "practice_emails"."summary_sent_for") = 1),
	CONSTRAINT "practice_emails_reminder_monday" CHECK (extract(isodow from "practice_emails"."reminder_sent_for") = 1)
);
--> statement-breakpoint
ALTER TABLE "practice_emails" ADD CONSTRAINT "practice_emails_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "practice_emails_on_idx" ON "practice_emails" USING btree ("user_id") WHERE "practice_emails"."weekly_summary" or "practice_emails"."reminder_day" is not null;