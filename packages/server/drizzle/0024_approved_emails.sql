CREATE TABLE "approved_emails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approved_emails_normal" CHECK ("approved_emails"."email" = lower(btrim("approved_emails"."email")) and "approved_emails"."email" <> '')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "approved_emails_email_idx" ON "approved_emails" USING btree ("email");