ALTER TABLE "marks" DROP CONSTRAINT "marks_reason";--> statement-breakpoint
ALTER TABLE "marks" DROP CONSTRAINT "marks_session_evidence";--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_reason" CHECK ("marks"."reason" in ('recall-review', 'mistake-corrected', 'debrief', 'coding-revision', 'record-revision', 'story', 'mock-loop'));--> statement-breakpoint
ALTER TABLE "marks" ADD CONSTRAINT "marks_session_evidence" CHECK (("marks"."reason" in ('mistake-corrected', 'debrief', 'record-revision', 'story')) = ("marks"."session_id" is not null));