CREATE TABLE "track_ranks" (
	"user_id" uuid NOT NULL,
	"track_id" text NOT NULL,
	"rank" text NOT NULL,
	"reached_at" timestamp with time zone NOT NULL,
	CONSTRAINT "track_ranks_user_id_track_id_pk" PRIMARY KEY("user_id","track_id"),
	CONSTRAINT "track_ranks_rank" CHECK ("track_ranks"."rank" in ('checked', 'approved', 'signed-off'))
);
--> statement-breakpoint
ALTER TABLE "track_ranks" ADD CONSTRAINT "track_ranks_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;