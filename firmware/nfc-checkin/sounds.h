#pragma once
#include <Arduino.h>

// One short soft beep each. A low duty keeps the passive buzzer quiet.
class Sounds {
 public:
  explicit Sounds(int pin) : pin_(pin) {}

  void begin() {
    pinMode(pin_, OUTPUT);
    digitalWrite(pin_, LOW);
  }
  void setQuiet(bool quiet) { quiet_ = quiet; }
  void ok() { beep(2000, 80); }
  // Tells you the box is ready, only the first time after it's plugged in.
  void readyOnce() {
    if (!ready_) ok();
    ready_ = true;
  }
  void attention() { beep(700, 120); }

 private:
  void beep(uint32_t frequency, uint32_t ms) {
    if (quiet_) return;
    ledcAttach(pin_, frequency, 10);
    ledcWrite(pin_, 20);
    delay(ms);
    ledcDetach(pin_);
    digitalWrite(pin_, LOW);
  }

  int pin_;
  bool ready_ = false, quiet_ = false;
};
