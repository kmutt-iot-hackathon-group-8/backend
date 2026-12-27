# ModTap backend

ModTap checks people in to events with a card tap. This repo has the API, the program for the check-in box (an ESP32 with a PN532 card reader and a touch screen), and the hosting setup. The website is in the `frontend` repo.

## Run it

You need Node 20 or later, pnpm and a Postgres database.

```bash
pnpm install
cp .env.example .env     # fill in DATABASE_URL and DEVICE_KEY
pnpm db:deploy           # creates the tables
pnpm run seed            # sample events; add -- --reset to clear everything first
pnpm dev                 # http://localhost:3000
```

Set `WEB_DIST` to the website's `dist` folder and the same server shows the website too. The box counts as offline after 20 seconds of silence, which `BOX_TIMEOUT_SECONDS` changes.

## Tests

`pnpm test` runs against the Postgres database named in `.env.test`, and clears it. Never point that file at real data.

## The box

The program is in `firmware/nfc-checkin`. Copy `secrets.example.h` to `secrets.h`, then fill in the Wi-Fi, the server addresses and the device key. Open the folder in the Arduino IDE with the ESP32 boards package installed, or run `arduino-cli compile --upload firmware/nfc-checkin`. It needs these libraries: TFT_eSPI, PN532, PN532_I2C and ArduinoJson.

| Part | Pins |
| --- | --- |
| PN532 card reader (I2C) | SDA 21, SCL 22 |
| Buzzer | 19 |
| Screen and touch | in `build_opt.h` and `nfc-checkin.ino` |

`film.h` and `fonts.h` hold Mod and the Thai and English letters. They're made by the tools in the `frontend` repo's `design` folder, so change her there and not here.

If presses land in the wrong place, hold the screen for 15 seconds and press the four dots it shows. To use the box for an event, the organiser taps their card on it and picks the event.

If the box can't join any Wi-Fi it knows, it opens its own network and shows a QR code. Join it with a phone and pick a Wi-Fi on the page that opens. Only 2.4 GHz networks work.

## Put it online

The API runs on Google Cloud Run. Cloudflare serves the website and passes `/api` on to it. Put `DATABASE_URL` and `DEVICE_KEY` in `.env.production`, check out the `frontend` repo next to this one, then run `hosting/deploy.sh`.
