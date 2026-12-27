-- Better Auth looks people up by their email in small letters.
UPDATE "users" SET "email" = lower("email")
WHERE "email" <> lower("email") AND NOT EXISTS (SELECT 1 FROM "users" "other" WHERE "other"."uid" <> "users"."uid" AND lower("other"."email") = lower("users"."email"));

ALTER TABLE "users" ALTER COLUMN "userpassword" DROP NOT NULL,
ADD COLUMN "emailverified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "image" TEXT,
ADD COLUMN "createdat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN "updatedat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- The old rows hold only a hash of the cookie, which can't be carried over. Everyone logs in again once.
DROP TABLE "sessions";

CREATE TABLE "sessions" (
    "id" SERIAL NOT NULL,
    "token" VARCHAR(64) NOT NULL,
    "uid" INTEGER NOT NULL,
    "expiresat" TIMESTAMP(3) NOT NULL,
    "ipaddress" TEXT,
    "useragent" TEXT,
    "createdat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sessions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "logins" (
    "id" SERIAL NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "accountid" VARCHAR(255) NOT NULL,
    "uid" INTEGER NOT NULL,
    "accesstoken" TEXT,
    "refreshtoken" TEXT,
    "idtoken" TEXT,
    "accesstokenexpiresat" TIMESTAMP(3),
    "refreshtokenexpiresat" TIMESTAMP(3),
    "scope" TEXT,
    "password" TEXT,
    "createdat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "logins_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "verifications" (
    "id" SERIAL NOT NULL,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresat" TIMESTAMP(3) NOT NULL,
    "createdat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedat" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "verifications_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "verifications_identifier_idx" ON "verifications"("identifier");
CREATE UNIQUE INDEX "sessions_token_key" ON "sessions"("token");
CREATE INDEX "sessions_uid_idx" ON "sessions"("uid");
CREATE UNIQUE INDEX "logins_provider_accountid_key" ON "logins"("provider", "accountid");
CREATE INDEX "logins_uid_idx" ON "logins"("uid");

ALTER TABLE "sessions" ADD CONSTRAINT "sessions_uid_fkey" FOREIGN KEY ("uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "logins" ADD CONSTRAINT "logins_uid_fkey" FOREIGN KEY ("uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE;
