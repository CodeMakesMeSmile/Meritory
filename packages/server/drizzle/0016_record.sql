CREATE TABLE "away_weeks" (
	"user_id" uuid NOT NULL,
	"week" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "away_weeks_user_id_week_pk" PRIMARY KEY("user_id","week"),
	CONSTRAINT "away_weeks_monday" CHECK (extract(isodow from "away_weeks"."week") = 1)
);
--> statement-breakpoint
CREATE TABLE "practice_goals" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"goal" smallint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "practice_goals_goal" CHECK ("practice_goals"."goal" between 1 and 7)
);
--> statement-breakpoint
CREATE TABLE "record_settings_history" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "record_settings_history_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" uuid NOT NULL,
	"until" timestamp with time zone NOT NULL,
	"time_zone" text NOT NULL,
	"day_starts_at" smallint NOT NULL,
	"goal" smallint NOT NULL,
	CONSTRAINT "record_settings_history_day_start" CHECK ("record_settings_history"."day_starts_at" between 0 and 23),
	CONSTRAINT "record_settings_history_goal" CHECK ("record_settings_history"."goal" between 1 and 7)
);
--> statement-breakpoint
ALTER TABLE "away_weeks" ADD CONSTRAINT "away_weeks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "practice_goals" ADD CONSTRAINT "practice_goals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "record_settings_history" ADD CONSTRAINT "record_settings_history_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "record_settings_history_user_idx" ON "record_settings_history" USING btree ("user_id","until");