-- DropForeignKey
ALTER TABLE "checkin_box" DROP CONSTRAINT "checkin_box_eventid_fkey";

-- DropForeignKey
ALTER TABLE "checkin_box" DROP CONSTRAINT "checkin_box_linkinguid_fkey";

-- AlterTable
ALTER TABLE "card_claims" ADD COLUMN     "boxid" INTEGER;

-- AlterTable
ALTER TABLE "history" ADD COLUMN     "boxid" INTEGER;

-- DropTable
DROP TABLE "checkin_box";

-- CreateTable
CREATE TABLE "boxes" (
    "boxid" SERIAL NOT NULL,
    "keyhash" VARCHAR(64) NOT NULL,
    "label" VARCHAR(40),
    "blocked" BOOLEAN NOT NULL DEFAULT false,
    "eventid" INTEGER,
    "setupby" INTEGER,
    "setupat" TIMESTAMP(3),
    "createdat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boxes_pkey" PRIMARY KEY ("boxid")
);

-- CreateTable
CREATE TABLE "box_setups" (
    "token" VARCHAR(32) NOT NULL,
    "boxid" INTEGER NOT NULL,
    "uid" INTEGER,
    "expiresat" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "box_setups_pkey" PRIMARY KEY ("token")
);

-- CreateIndex
CREATE UNIQUE INDEX "boxes_keyhash_key" ON "boxes"("keyhash");

-- CreateIndex
CREATE INDEX "boxes_eventid_idx" ON "boxes"("eventid");

-- CreateIndex
CREATE INDEX "box_setups_boxid_idx" ON "box_setups"("boxid");

-- AddForeignKey
ALTER TABLE "history" ADD CONSTRAINT "history_boxid_fkey" FOREIGN KEY ("boxid") REFERENCES "boxes"("boxid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "card_claims" ADD CONSTRAINT "card_claims_boxid_fkey" FOREIGN KEY ("boxid") REFERENCES "boxes"("boxid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boxes" ADD CONSTRAINT "boxes_eventid_fkey" FOREIGN KEY ("eventid") REFERENCES "events"("eventid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "boxes" ADD CONSTRAINT "boxes_setupby_fkey" FOREIGN KEY ("setupby") REFERENCES "users"("uid") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "box_setups" ADD CONSTRAINT "box_setups_boxid_fkey" FOREIGN KEY ("boxid") REFERENCES "boxes"("boxid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "box_setups" ADD CONSTRAINT "box_setups_uid_fkey" FOREIGN KEY ("uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

