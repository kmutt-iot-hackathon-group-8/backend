-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "AttendeeStatus" AS ENUM ('absent', 'present', 'registered');

-- CreateTable
CREATE TABLE "users" (
    "uid" SERIAL NOT NULL,
    "fname" VARCHAR(255) NOT NULL,
    "lname" VARCHAR(255) NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "cardid" VARCHAR(20),
    "userpassword" VARCHAR(255) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("uid")
);

-- CreateTable
CREATE TABLE "events" (
    "eventid" SERIAL NOT NULL,
    "eventowner" INTEGER,
    "eventdetail" TEXT,
    "eventimg" VARCHAR(255),
    "eventstartdate" DATE NOT NULL,
    "eventenddate" DATE NOT NULL,
    "eventstarttime" TIME(6) NOT NULL,
    "eventendtime" TIME(6) NOT NULL,
    "regisstart" DATE NOT NULL,
    "regisend" DATE NOT NULL,
    "contact" TEXT,
    "eventtitle" VARCHAR(255),
    "eventlocation" TEXT,

    CONSTRAINT "events_pkey" PRIMARY KEY ("eventid")
);

-- CreateTable
CREATE TABLE "attendees" (
    "eventid" INTEGER NOT NULL,
    "uid" INTEGER NOT NULL,
    "status" "AttendeeStatus" NOT NULL,

    CONSTRAINT "attendees_pkey" PRIMARY KEY ("eventid","uid")
);

-- CreateTable
CREATE TABLE "history" (
    "historyid" SERIAL NOT NULL,
    "uid" INTEGER NOT NULL,
    "eventid" INTEGER NOT NULL,
    "scannedat" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "history_pkey" PRIMARY KEY ("historyid")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- AddForeignKey
ALTER TABLE "events" ADD CONSTRAINT "events_eventowner_fkey" FOREIGN KEY ("eventowner") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "attendees" ADD CONSTRAINT "attendees_uid_fkey" FOREIGN KEY ("uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "history" ADD CONSTRAINT "history_uid_fkey" FOREIGN KEY ("uid") REFERENCES "users"("uid") ON DELETE CASCADE ON UPDATE CASCADE;

