# Tech debt

## The display library doesn't check that a font got its memory
- Added: 2026-12-29
- Where: firmware/nfc-checkin/screens.h, `useFont` (TFT_eSPI `loadMetrics` in Extensions/Smooth_font.cpp)
- What was skipped: every change of font frees the old font's tables and asks for about 6 KB for the new one, and the library writes into them without checking it got them. The band that pages are drawn in now checks free memory first and leaves its words out when there's too little. Words drawn straight on the screen still don't check.
- Why: the fix belongs in the library or in loading the three fonts once at the start (18 KB for good), and that needs a look at what the network can spare.
- Risk: the box restarts when memory runs out at the moment a font changes. It happened once in a check build, when Wi-Fi set-up opened while a page was drawn with a second font loaded. The normal build keeps one font at a time and only uses the band with 58 KB free.
- Fix: check `ESP.getMaxAllocHeap()` before `tft_.loadFont` as well, or keep the fonts loaded from the start if memory allows, then open Wi-Fi set-up a few dozen times in a row and watch for restarts.

## The box has never written a link on a real card
- Added: 2026-12-29
- Where: firmware/nfc-checkin/card_reader.h (`writeLink`), nfc-checkin.ino (the "Card links" pages), screens.h (the Settings row and the new pages)
- What was skipped: a run on the box with a real NTAG card, reading the card back with a phone, and a look at the new Settings row and pages on the screen
- Why: no card was at the box when this was built. What goes on the card is tested on a laptop (test/card-link.cpp).
- Risk: the reader may answer differently from what the code expects, so a card stays empty. The new row may sit badly on the screen.
- Fix: flash the box, pick "Card links" in Settings, hold an empty NTAG213 on it, then tap the card on an iPhone and on an Android phone

## Smaller pictures are made while someone waits
- Added: 2026-12-29
- Where: src/images.js (`smaller`)
- What was skipped: making the sizes once at upload and storing them. They're made on first request and kept in memory, up to 20 MB.
- Why: no database change, and pictures already uploaded get smaller sizes too
- Risk: after the server has been asleep, the first visitor waits for the resize as well as the wake-up
- Fix: add a table for the sizes, fill it in `savePicture`, and resize the existing pictures once

## The old card column is still there
- Added: 2026-12-27
- Where: prisma/schema.prisma (`User.oldCard`), prisma/migrations/8_several_cards
- What was skipped: dropping `users.cardid`. Cards live in the `cards` table now.
- Why: the version before this one still reads it while a new one is being put online
- Risk: a card number stays in the database after its owner removes the card
- Fix: once this version is online, add a migration that drops the column, and take `oldCard` out of the schema

## Nobody has tried the site on a real iPhone
- Added: 2026-12-27
- Where: the website, and the box's Wi-Fi page (firmware/nfc-checkin/wifi_page.h)
- What was skipped: a run through every page on a real iPhone. The checks used WebKit, the engine inside Safari, on a laptop.
- Why: no phone can be driven from here
- Risk: the zoom on forms, the keyboard, and the page that opens after joining the box's Wi-Fi can behave differently
- Fix: go through sign-up, a new card, making an event and the Wi-Fi page on an iPhone

## An unconfirmed address still blocks Google
- Added: 2026-12-27
- Where: src/auth.js (`disableImplicitLinking`)
- What was skipped: letting Google open an account that already has the same email. People connect the two themselves, logged in.
- Why: an account can exist before its address is confirmed, so the same email isn't proof yet
- Risk: someone can sign up with an address that isn't theirs. The real owner has to use "Forgot your password?" to get it.
- Fix: allow it for accounts with a confirmed address (`emailVerified`), and test that an unconfirmed one stays closed

## Live updates and limits live in one server's memory
- Added: 2026-12-27
- Where: src/live.js, src/cards.js, src/routes/accounts.js
- What was skipped: sharing live updates, the box's status and login limits between servers
- Why: one small server is enough for one box
- Risk: with two servers, some people miss live updates, the box can show the wrong event and the login limit doubles. `hosting/deploy.sh` holds it at one.
- Fix: send updates through Postgres LISTEN/NOTIFY and keep the limits in the database

## The date filter only sees the events that are loaded
- Added: 2026-12-29
- Where: the website's home page, `GET /api/events`
- What was skipped: asking the server for one date
- Why: it only shows with more than 200 events
- Risk: an older date can look empty, with no dot on the calendar, until "Show more" reaches it
- Fix: give `GET /api/events` a `date` parameter and use it when a date is picked

## The box has no room for updates over Wi-Fi
- Added: 2026-12-27
- Where: firmware/nfc-checkin/partitions.csv, film.h (more than half of the program)
- What was skipped: room for two copies of the program, which updates over Wi-Fi need. The program has nearly the whole chip to itself, and 90% of that is used.
- Why: Mod's film is 2 MB and the chip has 4 MB
- Risk: boxes that are already out can only be updated with a cable
- Fix: use an ESP32 with 16 MB

## Nothing tests the box's program
- Added: 2026-12-27
- Where: firmware/nfc-checkin
- What was skipped: a check that starts the program on a real box and waits for Wi-Fi, the server and the card reader
- Why: it needs a box on a cable
- Risk: a change can freeze the box and nobody notices until it's at a door. It happened once: drawing took all the time and the Wi-Fi never started.
- Fix: a script that uploads the program and fails if the log doesn't show `[card] reader ready` and `[server] using` within 30 seconds

## The box only knows Latin and Thai letters
- Added: 2026-12-27
- Where: firmware/nfc-checkin/letters.h, `fonts.h`
- What was skipped: Burmese, Chinese, Cyrillic and other scripts
- Why: the font has no letters for them, and Burmese and Chinese won't fit on the chip or need shaping the box can't do
- Risk: someone with such a name sees "Welcome!" without the name. The check-in still works.
- Fix: draw the name on the server and send it to the box as a picture

## Every box is built with the same factory key
- Added: 2026-12-27
- Where: firmware/nfc-checkin/secrets.h, src/boxes.js
- What was skipped: a different key for each box from the factory
- Why: there's one box
- Risk: someone who reads the key out of a box can register fake boxes. They still can't reach an event until an organiser sets them up.
- Fix: write a one-time key to each box when it's made
