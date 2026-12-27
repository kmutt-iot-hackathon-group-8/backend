![Mod, an anime girl in a red ant onesie, holds up a card next to the words "One card for every event"](docs/modtap.png)

# ModTap backend and check-in box

ModTap checks people in to events with a card tap. You link a card once, then tap it on the box at the door. It's online at [modtap.oakar.dev](https://modtap.oakar.dev).

This repo has the API, the program for the box (an ESP32 with a PN532 card reader and a touch screen), and the hosting setup. The website is in the [frontend repo](https://github.com/kmutt-iot-hackathon-group-8/frontend). Group 8 started ModTap at the KMUTT IoT Hackathon.

<img src="docs/box-screens.png" alt="Four screens of the box: picking an event, a new card, checking in without a card, and stopping" width="640">

## How a check-in works

1. The organiser taps their card on the box and picks the event.
2. A guest taps their card. The box sends its number to the API, which finds the person and checks them in.
3. The box greets them by name, and the organiser's guest list on the website changes right away.

A card nobody has linked gets a QR code. The guest scans it once to sign up, and that links the card and checks them in.

## Run it

You need Node 20 or later, pnpm and a Postgres database.

```bash
pnpm install
cp .env.example .env     # fill in DATABASE_URL, DEVICE_KEY and AUTH_SECRET
pnpm db:deploy           # creates the tables
pnpm run seed            # sample events; add -- --reset to clear everything first
pnpm dev                 # http://localhost:3000
```

Set `WEB_DIST` to the website's `dist` folder and the same server shows the website too. The box counts as offline after 20 seconds of silence, which `BOX_TIMEOUT_SECONDS` changes.

`AUTH_SECRET` signs the login cookies. Make one with `openssl rand -base64 32`. A new value logs everyone out.

## Log in with Google

The button shows once `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set. Make them in the Google Cloud console under "Google Auth Platform", as a web client with these redirect addresses:

- `https://modtap.oakar.dev/api/auth/callback/google`
- `http://localhost:3000/api/auth/callback/google`

Google refuses addresses such as `192.168.1.3`, so on a laptop open the site as `http://localhost:3000` and leave `PUBLIC_URL` out. Someone who already has a password account logs in with it first, then connects Google under "Your account".

## Emails

ModTap sends an email to confirm an address, to set a new password, and to say that a password changed. Set `RESEND_API_KEY` to a [Resend](https://resend.com) key that can send from the domain in `MAIL_FROM`. `node --env-file=.env scripts/check-mail.js` says if the key works. Without a key, the links are printed in the terminal on a laptop, and the website hides "Forgot your password?".

## Tests

`pnpm test` runs against the Postgres database named in `.env.test`, and clears it. Never point that file at real data. GitHub runs the tests on every push.

## The box

The program is in `firmware/nfc-checkin`. Copy `secrets.example.h` to `secrets.h`, then fill in the Wi-Fi, the server addresses and the device key. Open the folder in the Arduino IDE with the ESP32 boards package installed, or run `arduino-cli compile --upload firmware/nfc-checkin`. In the IDE, set "Partition Scheme" to "Custom" so it uses `partitions.csv`. The program can be 4,063,232 bytes at most, and the compiler doesn't check that. It needs these libraries: TFT_eSPI, PN532, PN532_I2C and ArduinoJson.

| Part | Pins |
| --- | --- |
| PN532 card reader (I2C) | SDA 21, SCL 22 |
| Buzzer | 19 |
| Screen and touch | in `build_opt.h` and `nfc-checkin.ino` |

`film.h` and `fonts.h` hold Mod and the Thai and English letters. They're made by the tools in the `frontend` repo's `design` folder, so change her there and not here.

If presses land in the wrong place, hold the screen for 15 seconds and press the four dots it shows. To use the box for an event, the organiser taps their card on it and picks the event.

If the box can't join any Wi-Fi it knows, it opens its own network and shows a QR code. Join it with a phone and pick a Wi-Fi on the page that opens. Only 2.4 GHz networks work.

## Put it online

The API runs on Google Cloud Run. Cloudflare serves the website and passes `/api` on to it. Put `DATABASE_URL`, `DEVICE_KEY` the two Google values and `RESEND_API_KEY` in `.env.production` (`AUTH_SECRET` is made the first time), check out the `frontend` repo next to this one, then run `hosting/deploy.sh`.
