#pragma once
#include <Arduino.h>

// One short soft beep each. A low duty keeps the passive buzzer quiet.
class Sounds {
 public:
  explicit Sounds(int pin) : pin_(pin) {}

  // A buzzer that a low pin switches on pulls the pin up, and has to rest high. Any other rests low.
  void begin() {
    pinMode(pin_, INPUT_PULLDOWN);
    delay(2);
    restLevel_ = digitalRead(pin_);
    Serial.println(restLevel_ == HIGH ? "[sound] buzzer rests high" : "[sound] buzzer rests low");
    rest();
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
    rest();
  }

  // After a tone the pin isn't a plain output, and digitalWrite does nothing until pinMode makes it one again.
  void rest() {
    pinMode(pin_, OUTPUT);
    digitalWrite(pin_, restLevel_);
  }

  int pin_;
  int restLevel_ = LOW;
  bool ready_ = false, quiet_ = false;
};
