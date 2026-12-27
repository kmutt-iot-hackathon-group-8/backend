# Tech debt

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

## Deleting an account takes an email
- Added: 2026-12-27
- Where: src/routes/accounts.js, `frontend/src/pages/Privacy.tsx`
- What was skipped: a "Delete my account" button and a way to download your data
- Why: the privacy page needed to go up first, and requests by email cover it for now
- Risk: every request is work by hand in the database, and one can be missed
- Fix: add `DELETE /api/me` with a confirmation, and decide what happens to events the person made

## Emails aren't checked
- Added: 2026-12-27
- Where: src/routes/accounts.js, src/auth.js
- What was skipped: a mail that proves the address belongs to the person who signs up
- Why: the project sends no email yet
- Risk: someone can sign up with an address that isn't theirs. The real owner can't use Google with that address until the account is gone.
- Fix: send a link by email, and let Google open an account once its address is proven

## Live updates and limits live in one server's memory
- Added: 2026-12-27
- Where: src/live.js, src/cards.js, src/routes/accounts.js
- What was skipped: sharing live updates, the box's status and login limits between servers
- Why: one small server is enough for one box
- Risk: with two servers, some people miss live updates, the box can show the wrong event and the login limit doubles. `hosting/deploy.sh` holds it at one.
- Fix: send updates through Postgres LISTEN/NOTIFY and keep the limits in the database

## The event list stops at 200
- Added: 2026-12-27
- Where: src/routes/accounts.js
- What was skipped: loading more events page by page
- Why: there are only a few events
- Risk: events past the first 200 don't show in the list
- Fix: add a cursor to `GET /api/events` and a "Show more" button on the home page

## The box has no room for updates over Wi-Fi
- Added: 2026-12-27
- Where: firmware/nfc-checkin/partitions.csv, film.h (more than half of the program)
- What was skipped: room for two copies of the program, which updates over Wi-Fi need. The program has nearly the whole chip to itself, and 88% of that is used.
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

## The box only knows Thai and Latin letters
- Added: 2026-12-27
- Where: firmware/nfc-checkin/letters.h, `fonts.h`
- What was skipped: Burmese, Chinese and other scripts
- Why: the font has no letters for them, and there's little space left
- Risk: someone with such a name sees "Welcome!" without the name. The check-in still works.
- Fix: draw the name on the server and send it to the box as a picture

## Every box is built with the same factory key
- Added: 2026-12-27
- Where: firmware/nfc-checkin/secrets.h, src/boxes.js
- What was skipped: a different key for each box from the factory
- Why: there's one box
- Risk: someone who reads the key out of a box can register fake boxes. They still can't reach an event until an organiser sets them up.
- Fix: write a one-time key to each box when it's made

## No password reset
- Added: 2026-12-27
- Where: src/routes/accounts.js
- What was skipped: a "Forgot password" link
- Why: the project sends no email yet
- Risk: a forgotten password locks the account for good
- Fix: send a one-hour, single-use link by email

## Nothing checks a push
- Added: 2026-12-27
- Where: both repos
- What was skipped: running the tests, lint and build on GitHub
- Why: the rewrite isn't on GitHub yet
- Risk: a broken change gets merged without anyone noticing
- Fix: add a GitHub Actions workflow with a Postgres service
