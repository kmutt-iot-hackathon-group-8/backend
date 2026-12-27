-- CreateTable
CREATE TABLE "cards" (
    "id" SERIAL NOT NULL,
    "cardid" VARCHAR(32) NOT NULL,
    "uid" INTEGER NOT NULL,
    "name" VARCHAR(40),

    CONSTRAINT "cards_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cards_cardid_key" ON "cards"("cardid");

-- CreateIndex
CREATE INDEX "cards_uid_idx" ON "cards"("uid");

-- AddForeignKey
ALTER TABLE "cards" ADD CONSTRAINT "cards_uid_fkey" FOREIGN KEY ("uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- The one card people could have until now. The old column stays while the previous version still runs.
INSERT INTO "cards" ("cardid", "uid") SELECT "cardid", "uid" FROM "users" WHERE "cardid" IS NOT NULL ORDER BY "uid";
