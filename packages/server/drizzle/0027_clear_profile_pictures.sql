-- Picture addresses kept from GitHub and Google were never shown, so none are kept
UPDATE "users" SET "image" = NULL WHERE "image" IS NOT NULL;