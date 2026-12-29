-- CreateTable
CREATE TABLE "card_links" (
    "code" VARCHAR(32) NOT NULL,
    "cardid" VARCHAR(32) NOT NULL,
    "createdat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "card_links_pkey" PRIMARY KEY ("code")
);

-- CreateIndex
CREATE UNIQUE INDEX "card_links_cardid_key" ON "card_links"("cardid");
