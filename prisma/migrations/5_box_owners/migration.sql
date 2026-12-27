-- AlterTable
ALTER TABLE "card_claims" ALTER COLUMN "cardid" DROP NOT NULL;

-- AlterTable
ALTER TABLE "boxes" ADD COLUMN     "ownerid" INTEGER,
ADD COLUMN     "shared" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "boxes_ownerid_idx" ON "boxes"("ownerid");

-- AddForeignKey
ALTER TABLE "boxes" ADD CONSTRAINT "boxes_ownerid_fkey" FOREIGN KEY ("ownerid") REFERENCES "users"("uid") ON DELETE SET NULL ON UPDATE CASCADE;
