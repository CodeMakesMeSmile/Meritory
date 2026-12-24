CREATE TABLE "skill_request_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"request_id" uuid NOT NULL,
	"job_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"quote" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"key" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"track_id" text,
	"chapter_id" text,
	"skill_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "skill_requests_status" CHECK ("skill_requests"."status" in ('requested', 'planned', 'added', 'not_planned')),
	CONSTRAINT "skill_requests_skill_whole" CHECK (("skill_requests"."track_id" is null) = ("skill_requests"."skill_id" is null) and ("skill_requests"."chapter_id" is null) = ("skill_requests"."skill_id" is null))
);
--> statement-breakpoint
ALTER TABLE "skill_request_links" ADD CONSTRAINT "skill_request_links_request_id_skill_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."skill_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_request_links" ADD CONSTRAINT "skill_request_links_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_request_links" ADD CONSTRAINT "skill_request_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "skill_request_links_line_idx" ON "skill_request_links" USING btree ("job_id","quote");--> statement-breakpoint
CREATE INDEX "skill_request_links_request_idx" ON "skill_request_links" USING btree ("request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "skill_requests_key_idx" ON "skill_requests" USING btree ("key");