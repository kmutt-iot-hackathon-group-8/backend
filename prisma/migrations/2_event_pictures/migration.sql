CREATE TABLE "event_pictures" (
    "id" UUID NOT NULL,
    "eventid" INTEGER NOT NULL,
    "type" VARCHAR(20) NOT NULL,
    "bytes" BYTEA NOT NULL,

    CONSTRAINT "event_pictures_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "event_pictures_eventid_key" ON "event_pictures"("eventid");

ALTER TABLE "event_pictures" ADD CONSTRAINT "event_pictures_eventid_fkey" FOREIGN KEY ("eventid") REFERENCES "events"("eventid") ON DELETE CASCADE ON UPDATE CASCADE;
