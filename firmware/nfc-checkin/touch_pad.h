#pragma once
#include <Preferences.h>
#include <Arduino.h>
#include <SPI.h>

struct Point {
  int x;
  int y;
};

// Reads the XPT2046 chip behind the touch panel.
class TouchChip {
 public:
  explicit TouchChip(int cs) : cs_(cs) {}

  void begin(SPIClass& bus) {
    bus_ = &bus;
    pinMode(cs_, OUTPUT);
    digitalWrite(cs_, HIGH);
  }

  // How hard the panel is pressed, or 0 when nobody touches it.
  int read(Point& at) {
    bus_->beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));
    digitalWrite(cs_, LOW);
    int press = ask(0xB1) + 4095 - ask(0xC1);
    ask(0x91);  // the first position after measuring the pressure is noisy
    int x1 = ask(0x91), y1 = ask(0xD1), x2 = ask(0x91), y2 = ask(0xD1);
    ask(0xD0);
    digitalWrite(cs_, HIGH);
    bus_->endTransaction();
    at = {(x1 + x2) / 2, (y1 + y2) / 2};
    bool onPanel = at.x > EDGE && at.x < 4095 - EDGE && at.y > EDGE && at.y < 4095 - EDGE;
    return press > FIRM_PRESS && onPanel && abs(x1 - x2) < STEADY && abs(y1 - y2) < STEADY ? press : 0;
  }

 private:
  static const int FIRM_PRESS = 250;  // untouched it reads up to about 170, a click peaks at 800 or more
  static const int EDGE = 150;        // noise reads as the very edge, a finger never does
  static const int STEADY = 100;

  int ask(uint8_t what) {
    bus_->transfer(what);
    return bus_->transfer16(0) >> 3;
  }

  SPIClass* bus_ = nullptr;
  int cs_;
};

// The touch panel, read from its own task so a quick press isn't missed while the card reader is busy.
class TouchPad {
 public:
  explicit TouchPad(int cs) : chip_(cs) {}

  void begin(SPIClass& bus, int priority) {
    chip_.begin(bus);
    presses_ = xQueueCreate(1, sizeof(Point));
    Preferences store;
    store.begin("touch", true);
    float saved[6];
    if (store.getBytes("map", saved, sizeof(saved)) == sizeof(saved)) memcpy(map_, saved, sizeof(map_));
    store.end();
    xTaskCreatePinnedToCore([](void* self) { static_cast<TouchPad*>(self)->task(); }, "touch", 3072, this, priority, nullptr, 1);
  }

  bool heldFor(uint32_t ms) const { return downSince_ != 0 && millis() - downSince_ > ms; }
  void forgetPresses() { xQueueReset(presses_); }

  // True once for each press, with its place on the screen.
  bool pressed(Point& at) {
    Point raw;
    if (!xQueueReceive(presses_, &raw, 0)) return false;
    at = {(int)(map_[0] * raw.x + map_[1] * raw.y + map_[2]), (int)(map_[3] * raw.x + map_[4] * raw.y + map_[5])};
    Serial.printf("[touch] %d, %d\n", at.x, at.y);
    return true;
  }

  // Three dots give the panel's position and direction, a fourth one checks the result.
  template <typename ShowDot>
  bool calibrate(ShowDot showDot, uint32_t waitMs) {
    const Point dots[] = {{50, 50}, {270, 120}, {160, 190}, {270, 50}};
    Point raw[4];
    forgetPresses();
    for (int i = 0; i < 4; i++) {
      showDot(dots[i], i);
      if (!xQueueReceive(presses_, &raw[i], pdMS_TO_TICKS(waitMs))) return false;
      Serial.printf("[touch] dot %d read %d, %d\n", i + 1, raw[i].x, raw[i].y);
    }
    float x1 = raw[0].x - raw[2].x, y1 = raw[0].y - raw[2].y, x2 = raw[1].x - raw[2].x, y2 = raw[1].y - raw[2].y;
    float area = x1 * y2 - x2 * y1;
    if (fabsf(area) < 100000) return false;
    float found[6];
    for (int axis = 0; axis < 2; axis++) {
      auto place = [&](int i) { return (float)(axis == 0 ? dots[i].x : dots[i].y); };
      float d1 = place(0) - place(2), d2 = place(1) - place(2);
      float* row = found + axis * 3;
      row[0] = (d1 * y2 - d2 * y1) / area;
      row[1] = (x1 * d2 - x2 * d1) / area;
      row[2] = place(2) - row[0] * raw[2].x - row[1] * raw[2].y;
    }
    float missX = found[0] * raw[3].x + found[1] * raw[3].y + found[2] - dots[3].x;
    float missY = found[3] * raw[3].x + found[4] * raw[3].y + found[5] - dots[3].y;
    Serial.printf("[touch] off by %.0f, %.0f\n", missX, missY);
    if (fabsf(missX) > 25 || fabsf(missY) > 25) return false;
    memcpy(map_, found, sizeof(map_));
    Preferences store;
    store.begin("touch", false);
    store.putBytes("map", map_, sizeof(map_));
    store.end();
    return true;
  }

 private:
  static const int STEADY = 80;  // two readings in a row have to agree on the place
  static const int EVERY_MS = 5;  // a quick tap can be over in 10 to 20 ms

  void task() {
    uint32_t lastDown = 0;
    bool sent = false;
    Point before = {};
    for (;;) {
      vTaskDelay(pdMS_TO_TICKS(EVERY_MS));
      Point raw;
      if (!chip_.read(raw)) {
        if (downSince_ && millis() - lastDown > 60) {
          downSince_ = 0;
          sent = false;
        }
        continue;
      }
      lastDown = millis();
      if (downSince_ == 0) downSince_ = lastDown;
      bool steady = abs(raw.x - before.x) < STEADY && abs(raw.y - before.y) < STEADY;
      before = raw;
      if (sent || !steady) continue;
      sent = true;
      xQueueOverwrite(presses_, &raw);
    }
  }

  TouchChip chip_;
  QueueHandle_t presses_ = nullptr;
  volatile uint32_t downSince_ = 0;
  // From readings to a place on the screen, measured on this kind of panel. The dots replace it.
  float map_[6] = {-0.0857f, 0, 331.4f, 0, -0.064f, 251.2f};
};
