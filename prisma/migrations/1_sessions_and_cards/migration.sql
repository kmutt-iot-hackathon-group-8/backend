-- Rows left behind by events that were deleted before attendees and history pointed at them.
DELETE FROM "attendees" WHERE "eventid" NOT IN (SELECT "eventid" FROM "events");
DELETE FROM "history" WHERE "eventid" NOT IN (SELECT "eventid" FROM "events");

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "cardid" SET DATA TYPE VARCHAR(32);

-- CreateTable
CREATE TABLE "sessions" (
    "tokenhash" VARCHAR(64) NOT NULL,
    "uid" INTEGER NOT NULL,
    "expiresat" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("tokenhash")
);

-- CreateTable
CREATE TABLE "card_claims" (
    "token" VARCHAR(32) NOT NULL,
    "cardid" VARCHAR(32) NOT NULL,
    "eventid" INTEGER,
    "expiresat" TIMESTAMP(3) NOT NULL,
    "claimedby" VARCHAR(255),

    CONSTRAINT "card_claims_pkey" PRIMARY KEY ("token")
);

-- CreateTable
CREATE TABLE "checkin_box" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "eventid" INTEGER,
    "lastseenat" TIMESTAMP(3),
    "linkinguid" INTEGER,
    "linkingexpiresat" TIMESTAMP(3),

    CONSTRAINT "checkin_box_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sessions_uid_idx" ON "sessions"("uid");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_box_eventid_key" ON "checkin_box"("eventid");

-- CreateIndex
CREATE UNIQUE INDEX "checkin_box_linkinguid_key" ON "checkin_box"("linkinguid");

-- CreateIndex
CREATE UNIQUE INDEX "users_cardid_key" ON "users"("cardid");

-- CreateIndex
CREATE INDEX "events_eventowner_idx" ON "events"("eventowner");

-- CreateIndex
CREATE INDEX "events_eventenddate_idx" ON "events"("eventenddate");

-- CreateIndex
CREATE INDEX "attendees_uid_idx" ON "attendees"("uid");

-- CreateIndex
CREATE INDEX "history_eventid_idx" ON "history"("eventid");

-- AddForeignKey
ALTER TABLE "attendees" ADD CONSTRAINT "attendees_eventid_fkey" FOREIGN KEY ("eventid") REFERENCES "events"("eventid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "history" ADD CONSTRAINT "history_eventid_fkey" FOREIGN KEY ("eventid") REFERENCES "events"("eventid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_uid_fkey" FOREIGN KEY ("uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_claims" ADD CONSTRAINT "card_claims_eventid_fkey" FOREIGN KEY ("eventid") REFERENCES "events"("eventid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_box" ADD CONSTRAINT "checkin_box_eventid_fkey" FOREIGN KEY ("eventid") REFERENCES "events"("eventid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "checkin_box" ADD CONSTRAINT "checkin_box_linkinguid_fkey" FOREIGN KEY ("linkinguid") REFERENCES "users"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

