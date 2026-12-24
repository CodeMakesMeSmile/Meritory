CREATE TABLE "job_requirements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"job_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"quote" text NOT NULL,
	"required" boolean NOT NULL,
	"track_id" text,
	"chapter_id" text,
	"skill_id" text,
	"added" boolean DEFAULT false NOT NULL,
	CONSTRAINT "job_requirements_skill_whole" CHECK (("job_requirements"."track_id" is null) = ("job_requirements"."skill_id" is null) and ("job_requirements"."chapter_id" is null) = ("job_requirements"."skill_id" is null))
);
--> statement-breakpoint
CREATE TABLE "jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"title" text NOT NULL,
	"company" text NOT NULL,
	"interview_on" date,
	"posting" text NOT NULL,
	"status" text NOT NULL,
	"request_id" uuid NOT NULL,
	"read_started_at" timestamp with time zone NOT NULL,
	"active" boolean DEFAULT false NOT NULL,
	"confirmed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "jobs_status" CHECK ("jobs"."status" in ('reading', 'read_failed', 'checking', 'confirmed'))
);
--> statement-breakpoint
ALTER TABLE "ai_calls" ADD COLUMN "final" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "job_requirements" ADD CONSTRAINT "job_requirements_job_id_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."jobs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "jobs" ADD CONSTRAINT "jobs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "job_requirements_position_idx" ON "job_requirements" USING btree ("job_id","position");--> statement-breakpoint
CREATE INDEX "jobs_user_idx" ON "jobs" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "jobs_active_idx" ON "jobs" USING btree ("user_id") WHERE "jobs"."active";