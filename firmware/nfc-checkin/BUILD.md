# Build the check-in box

This is the program for the ModTap check-in box. It runs on an ESP32 with a PN532 card reader, a small colour screen and a touch panel, and a passive buzzer for sounds.

This guide lists the parts, the pins, how to flash the board and how to make `secrets.h`. The code gives the pins. Anything the code can't tell (exact part models, power, a few wires) is in the last section, "Confirm before you wire it". Don't wire those parts from this guide alone.

## Wiring

![Wiring diagram: the ESP32 pins wired to the screen with touch panel, the PN532 card reader and the buzzer](wiring.svg)

Solid lines are pins the code sets. Dashed lines are power and ground, which the code doesn't set, so they're marked "confirm". A [PNG copy](wiring.png) is here too, if the SVG doesn't show.

This is a photo of a build on a breadboard, with the screen module fixed to the case above it. Its wires aren't labelled, and nobody has traced them to pins yet, so use the diagram and the pin table for the wiring.

![Photo of a build: the ESP32 on a breadboard, wired to the card reader and the screen](wiring-photo.jpg)

Every pin below comes from a file in this folder, and the file and line are in brackets.

## Parts

- **ESP32 development board** with 4 MB of flash and a USB port. The partition table fills exactly 4 MB [`partitions.csv`], and the board is set up as a generic `esp32:esp32:esp32` in [`sketch.yaml`]. The exact board is in the confirm list.
- **PN532 NFC card reader**, used over I2C. The code uses the `PN532_I2C` library [`card_reader.h:3-4`].
- **ILI9341 colour screen with a touch panel.** The screen driver is set in [`build_opt.h:1`]. The touch chip is an XPT2046 [`touch_pad.h:10`]. It's a module of its own, not part of the ESP32 board. In the build in the photo it's hot glued inside the case, like the other parts, and wired with jumper wires.
- **Passive buzzer.** The code makes tones with `ledcAttach` [`sounds.h:29`].
- **Libraries:** TFT_eSPI, the PN532 library (it provides `PN532.h` and `PN532_I2C.h`), ArduinoJson, and the ESP32 core's own `WiFi`, `WebServer`, `DNSServer`, `HTTPClient` and `Preferences`.

## Pins

The screen and the touch panel share the same module, but they use separate SPI buses on the ESP32. The screen uses HSPI [`build_opt.h:1`] and the touch uses VSPI [`nfc-checkin.ino:26`].

Screen (TFT_eSPI, build flags):

| Screen pin | ESP32 GPIO | Source |
| --- | --- | --- |
| MISO | 12 | `build_opt.h:2` |
| MOSI | 13 | `build_opt.h:2` |
| SCLK (clock) | 14 | `build_opt.h:2` |
| CS | 15 | `build_opt.h:2` |
| DC | 2 | `build_opt.h:2` |
| RST | none (`-1`) | `build_opt.h:2` |

Touch panel (XPT2046):

| Touch pin | ESP32 GPIO | Source |
| --- | --- | --- |
| CLK | 25 | `nfc-checkin.ino:14` |
| MOSI (DIN) | 32 | `nfc-checkin.ino:14` |
| MISO (DOUT) | 39 | `nfc-checkin.ino:14` |
| CS | 33 | `nfc-checkin.ino:14`, `build_opt.h:2` |

GPIO 39 can only be an input on the ESP32, which is fine for MISO.

Card reader (PN532, I2C):

| Reader pin | ESP32 GPIO | Source |
| --- | --- | --- |
| SDA | 21 | `nfc-checkin.ino:13` |
| SCL | 22 | `nfc-checkin.ino:13` |

Buzzer:

| Buzzer pin | ESP32 GPIO | Source |
| --- | --- | --- |
| Signal | 19 | `nfc-checkin.ino:13` |

The box doesn't read the screen's backlight or the touch panel's IRQ pin, so the code gives no pin for them.

## Flash it

Use `arduino-cli` from the `backend` folder.

1. Install the ESP32 core. The buzzer code calls `ledcAttach`, which is the API from core 3.x, so use a 3.x version.

   ```bash
   arduino-cli core install esp32:esp32
   ```

2. Install the libraries. Check the exact library names in your Arduino library manager, because the PN532 library is named differently in different places.

   ```bash
   arduino-cli lib install "TFT_eSPI" "ArduinoJson"
   arduino-cli lib install "PN532"
   ```

3. Make `secrets.h` (see below).

4. Compile and upload from the `backend` folder:

   ```bash
   arduino-cli compile --upload firmware/nfc-checkin
   ```

   [`sketch.yaml`] already sets the board and the port (`/dev/ttyACM0`). If your board shows up under another name, such as `/dev/ttyUSB0`, add `-p /dev/ttyUSB0`.

The screen settings live in `build_opt.h`. Don't edit a `User_Setup.h` for TFT_eSPI, because `build_opt.h` sets `USER_SETUP_LOADED` and skips that file.

## Make secrets.h

`secrets.h` holds the Wi-Fi details and the server key, so it isn't in git. The folder's `.gitignore` already lists it.

1. Copy the example:

   ```bash
   cp firmware/nfc-checkin/secrets.example.h firmware/nfc-checkin/secrets.h
   ```

2. Open `secrets.h` and fill in these three things:
   - `WIFI_NETWORKS`: one `{"network name", "password"}` line for each Wi-Fi the box should try. Use 2.4 GHz networks only, because the ESP32 can't see 5 GHz.
   - `SERVER_ADDRESSES`: the addresses to try, in order. The box uses the first one that answers. The example lists the live site and a laptop running the backend.
   - `DEVICE_KEY`: the same value as `DEVICE_KEY` in the server's `.env` (see the backend README).

Don't commit `secrets.h`, and don't post its contents anywhere.

## Confirm before you wire it

The code doesn't answer these, so they're still open. Check each one before you wire the box, and fill in the answers here once they're known.

- **Parts:** the exact ESP32 board, the PN532 module, the screen (size and driver board), and the buzzer (passive or active, and its voltage).
- **Power:** which pins take 3.3 V or 5 V and which take GND, for the screen, the touch panel, the PN532 and the buzzer. The code only sets the signal pins.
- **Logic level:** whether the screen, the touch chip and the PN532 accept 3.3 V signals from the ESP32 without a level shifter.
- **Screen RST:** the code sets `TFT_RST` to `-1`, so it doesn't drive the reset line. Find out whether the module's RST goes to the ESP32's reset, to 3.3 V, or is left open.
- **Screen backlight:** which pin or power line lights it, if it isn't always on.
- **PN532 mode:** which switch or jumper puts the module into I2C mode, and whether SDA and SCL need pull-up resistors.
- **Buzzer wiring:** whether the buzzer goes straight from GPIO 19 to GND, or through a transistor with its own supply. `sounds.h:11-16` reads at boot whether the pin rests high or low, so either works in the code.
- **Photo:** the wires in the build photo haven't been traced to pins. Check them against the diagram before the photo is used as a reference.
- **Library and core versions:** the code doesn't pin them. Write down the versions that work.
- **Build check:** this guide wasn't compiled or flashed while it was written, so the flash steps are unverified. Check that `arduino-cli` picks up the flags in `build_opt.h`.
