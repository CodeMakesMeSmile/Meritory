ALTER TABLE "company_facts" ADD COLUMN "question" text;--> statement-breakpoint
ALTER TABLE "company_facts" ADD COLUMN "card_version" integer;--> statement-breakpoint
ALTER TABLE "company_facts" ADD CONSTRAINT "company_facts_card" CHECK ("company_facts"."card_version" is null or ("company_facts"."kept" and "company_facts"."question" is not null));