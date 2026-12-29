#pragma once
#include <Wire.h>
#include <PN532_I2C.h>
#include <PN532.h>
#include "card_link.h"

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
    uint8_t size;
    kind_ = found ? nfc_.getBuffer(&size)[KIND_AT] : NO_CARD;
    String id;
    for (uint8_t i = 0; found && i < length; i++) {
      if (i) id += ":";
      if (uid[i] < 0x10) id += "0";
      id += String(uid[i], HEX);
    }
    id.toUpperCase();
    return id;
  }

  // Of the cards the box reads, only NFC type 2 ones (NTAG, Ultralight) can hold a link that a phone opens by itself.
  bool takesLinks() const { return kind_ == TYPE_2; }

  enum class Link : uint8_t { Written, Already, NotEmpty, CantHold, Slipped };

  // TODO(techdebt): The box has never written a link on a real card
  // Puts the link on the card that scan() just found. It only writes on an empty card, and checks what it wrote.
  Link writeLink(const char* url) {
    uint8_t memory[card_link::READ_BYTES];
    card_link::Writes writes;
    if (!read(memory)) return Link::Slipped;
    card_link::Plan plan = card_link::plan(memory, sizeof(memory), url, writes);
    if (plan == card_link::Plan::Same) return Link::Already;
    if (plan == card_link::Plan::HasData) return Link::NotEmpty;
    if (plan != card_link::Plan::Write) return Link::CantHold;
    for (int i = 0; i < writes.count; i++) {
      uint8_t size;
      if (!nfc_.mifareultralight_WritePage(writes.list[i].page, writes.list[i].bytes) || nfc_.getBuffer(&size)[0] != 0) return Link::Slipped;
    }
    bool there = read(memory) && card_link::plan(memory, sizeof(memory), url, writes) == card_link::Plan::Same;
    return there ? Link::Written : Link::Slipped;
  }

 private:
  static const uint32_t SCAN_GAP_MS = 200;
  // Where the library leaves the card's kind after a scan, and the kind of a type 2 card.
  static const uint8_t KIND_AT = 4, TYPE_2 = 0x00, NO_CARD = 0xFF;

  // One answer from the card holds 4 pages. The library hands out the first and keeps all 4 in its buffer.
  bool read(uint8_t* memory) {
    const int pages = 4;
    for (int at = 0; at < card_link::READ_BYTES; at += pages * card_link::PAGE) {
      uint8_t first[card_link::PAGE], size;
      if (!nfc_.mifareultralight_ReadPage(card_link::FIRST_PAGE + at / card_link::PAGE, first)) return false;
      memcpy(memory + at, nfc_.getBuffer(&size) + 1, pages * card_link::PAGE);
    }
    return true;
  }

  int sda_, scl_;
  uint8_t kind_ = NO_CARD;
  uint32_t lastScan_ = 0;
  QuietI2C bus_;
  PN532 nfc_;
};
