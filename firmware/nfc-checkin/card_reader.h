#pragma once
#include <Wire.h>
#include <PN532_I2C.h>
#include <PN532.h>

// The PN532 has no reset wire here, so it keeps its state when the ESP32 restarts.
// A restart in the middle of a message leaves a stale reply behind, and the first
// request after it can fail. Quiet gaps make that rare, and begin() retries.
class QuietI2C : public PN532_I2C {
 public:
  explicit QuietI2C(TwoWire& wire) : PN532_I2C(wire) {}
  int16_t readResponse(uint8_t buf[], uint8_t len, uint16_t timeout) override {
    delay(RESPONSE_DELAY_MS);
    return PN532_I2C::readResponse(buf, len, timeout);
  }

 private:
  static const uint32_t RESPONSE_DELAY_MS = 40;
};

class CardReader {
 public:
  CardReader(int sda, int scl) : sda_(sda), scl_(scl), bus_(Wire), nfc_(bus_) {}

  bool begin() {
    Wire.end();
    pinMode(sda_, INPUT_PULLUP);
    pinMode(scl_, INPUT_PULLUP);
    delay(5);
    if (digitalRead(scl_) == LOW) return false;
    Wire.begin(sda_, scl_);
    nfc_.begin();
    for (int attempt = 0; attempt < 5; attempt++) {
      if (responds()) {
        nfc_.setPassiveActivationRetries(0x02);
        nfc_.SAMConfig();  // the library returns false here even when it works
        return true;
      }
      delay(50);
    }
    return false;
  }

  bool responds() { return nfc_.getFirmwareVersion() != 0; }

  // Returns the card id as "AA:BB:CC:DD", or an empty string when there is no card.
  String scan() {
    if (millis() - lastScan_ < SCAN_GAP_MS) return "";
    uint8_t uid[10] = {0};
    uint8_t length = 0;
    bool found = nfc_.readPassiveTargetID(PN532_MIFARE_ISO14443A, uid, &length, 150);
    lastScan_ = millis();
    String id;
    for (uint8_t i = 0; found && i < length; i++) {
      if (i) id += ":";
      if (uid[i] < 0x10) id += "0";
      id += String(uid[i], HEX);
    }
    id.toUpperCase();
    return id;
  }

 private:
  static const uint32_t SCAN_GAP_MS = 200;
  int sda_, scl_;
  uint32_t lastScan_ = 0;
  QuietI2C bus_;
  PN532 nfc_;
};
