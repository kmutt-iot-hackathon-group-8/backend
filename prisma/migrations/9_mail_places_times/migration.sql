-- Links sent by email. Only a hash is kept, so a copy of the database can't open an account.
CREATE TABLE "mail_links" (
    "hash" VARCHAR(64) NOT NULL,
    "uid" INTEGER NOT NULL,
    "purpose" VARCHAR(10) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "expiresat" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "mail_links_pkey" PRIMARY KEY ("hash")
);
CREATE INDEX "mail_links_uid_idx" ON "mail_links"("uid");
ALTER TABLE "mail_links" ADD CONSTRAINT "mail_links_uid_fkey" FOREIGN KEY ("uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "events" ADD COLUMN "places" INTEGER;

ALTER TABLE "attendees" ADD COLUMN "checkedinat" TIMESTAMP(3);
UPDATE "attendees" a SET "checkedinat" = h."first"
FROM (SELECT "uid", "eventid", MIN("scannedat") AS "first" FROM "history" GROUP BY "uid", "eventid") h
WHERE a."uid" = h."uid" AND a."eventid" = h."eventid" AND a."status" = 'present';
