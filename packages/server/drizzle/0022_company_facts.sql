CREATE TABLE "company_facts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"fact" text NOT NULL,
	"quote" text,
	"url" text,
	"from_company" boolean DEFAULT false NOT NULL,
	"found_on" date,
	"kept" boolean DEFAULT false NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"mine" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_facts_sourced" CHECK ("company_facts"."mine" or ("company_facts"."quote" is not null and "company_facts"."url" is not null and "company_facts"."found_on" is not null))
);
--> statement-breakpoint
CREATE TABLE "company_lookups" (
	"job_id" uuid PRIMARY KEY NOT NULL,
	"website" text NOT NULL,
	"status" text NOT NULL,
	"request_id" uuid NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	CONSTRAINT "company_lookups_status" CHECK ("company_lookups"."status" in ('looking', 'failed', 'found'))
);
--> statement-breakpoint
ALTER TABLE "ai_calls" ADD COLUMN "web_searches" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "company_facts" ADD CONSTRAINT "company_facts_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_lookups" ADD CONSTRAINT "company_lookups_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "company_facts_job_idx" ON "company_facts" USING btree ("job_id","position");