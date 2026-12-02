CREATE TABLE "practice_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"language" text NOT NULL,
	"status" text NOT NULL,
	"passed" smallint NOT NULL,
	"total" smallint NOT NULL,
	"tests" jsonb NOT NULL,
	"code" text NOT NULL,
	"duration_ms" integer NOT NULL,
	"ran_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_runs_language" CHECK ("practice_runs"."language" in ('typescript', 'python')),
	CONSTRAINT "practice_runs_status" CHECK ("practice_runs"."status" in ('pass', 'fail', 'error')),
	CONSTRAINT "practice_runs_code" CHECK (octet_length("practice_runs"."code") <= 65536),
	CONSTRAINT "practice_runs_counts" CHECK ("practice_runs"."passed" between 0 and "practice_runs"."total")
);
--> statement-breakpoint
CREATE TABLE "practice_scores" (
	"session_id" uuid NOT NULL,
	"criterion_id" text NOT NULL,
	"level" smallint NOT NULL,
	CONSTRAINT "practice_scores_session_id_criterion_id_pk" PRIMARY KEY("session_id","criterion_id"),
	CONSTRAINT "practice_scores_level" CHECK ("practice_scores"."level" between 1 and 4)
);
--> statement-breakpoint
CREATE TABLE "practice_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"track_id" text NOT NULL,
	"chapter_id" text NOT NULL,
	"exercise_id" text NOT NULL,
	"exercise_version" integer NOT NULL,
	"kind" text NOT NULL,
	"rubric_id" text NOT NULL,
	"rubric_version" integer NOT NULL,
	"mode" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ends_at" timestamp with time zone,
	"locked_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"active_seconds" integer,
	"answer" text,
	"total" smallint,
	"max" smallint,
	"passed" boolean,
	"cause" text,
	"lesson" text,
	"looked_up" boolean,
	"explained" boolean,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_sessions_kind" CHECK ("practice_sessions"."kind" in ('coding', 'design')),
	CONSTRAINT "practice_sessions_mode" CHECK ("practice_sessions"."mode" in ('practice', 'rehearsal')),
	CONSTRAINT "practice_sessions_deadline" CHECK (("practice_sessions"."mode" = 'rehearsal') = ("practice_sessions"."ends_at" is not null)),
	CONSTRAINT "practice_sessions_active" CHECK ("practice_sessions"."active_seconds" between 0 and 86400),
	CONSTRAINT "practice_sessions_answer" CHECK (char_length("practice_sessions"."answer") <= 20000),
	CONSTRAINT "practice_sessions_cause" CHECK ("practice_sessions"."cause" in ('unknown-approach', 'wrong-invariant', 'code-bug', 'missed-edge-case', 'unsure-language', 'cant-explain', 'out-of-time', 'froze')),
	CONSTRAINT "practice_sessions_lesson" CHECK (char_length("practice_sessions"."lesson") <= 200)
);
--> statement-breakpoint
ALTER TABLE "practice_runs" ADD CONSTRAINT "practice_runs_session_id_practice_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."practice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_scores" ADD CONSTRAINT "practice_scores_session_id_practice_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."practice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_sessions" ADD CONSTRAINT "practice_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "practice_runs_session_idx" ON "practice_runs" USING btree ("session_id","ran_at");--> statement-breakpoint
CREATE INDEX "practice_sessions_exercise_idx" ON "practice_sessions" USING btree ("user_id","track_id","exercise_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "practice_sessions_open_idx" ON "practice_sessions" USING btree ("user_id","track_id","exercise_id","mode") WHERE "practice_sessions"."finished_at" is null;