// A stand-in for the ESP32's Arduino.h with one pin and a buzzer on it, so sounds.h can run on a laptop.
// The pin follows the rules of esp32 core 3.3: a tone takes the pin over, and afterwards
// digitalWrite does nothing until pinMode has made it a plain pin again.
#pragma once
#include <cstdint>
#include <vector>

enum : uint8_t { LOW = 0, HIGH = 1 };
enum : uint8_t { INPUT = 0x01, OUTPUT = 0x03, INPUT_PULLUP = 0x05, INPUT_PULLDOWN = 0x09 };

// LowIsOff: the pin feeds the buzzer, or a transistor that a high pin switches on.
// LowIsOn: a transistor that a low pin switches on, or a buzzer between the supply and the pin. It pulls the pin up.
enum class Wiring { LowIsOff, LowIsOn };

struct Tone {
  uint32_t frequency, ms;
  uint8_t bits;
  uint32_t duty;
};

struct FakeBoard {
  Wiring wiring = Wiring::LowIsOff;
  enum class Pin { Floating, PulledDown, PulledUp, Driven, Tone } pin = Pin::Floating;
  bool plain = false;  // pinMode has been called since the last tone
  uint8_t level = LOW;  // what the pin puts out once it drives
  std::vector<Tone> tones;
  Tone playing = {};

  // True while current runs through the buzzer, or while nothing holds it off.
  bool buzzerPowered() const {
    if (pin == Pin::Tone) return true;
    if (pin != Pin::Driven) return wiring == Wiring::LowIsOff ? pin != Pin::PulledDown : pin != Pin::PulledUp;
    return wiring == Wiring::LowIsOff ? level == HIGH : level == LOW;
  }
};

inline FakeBoard board;

inline void pinMode(uint8_t, uint8_t mode) {
  board.plain = true;
  board.pin = mode == OUTPUT ? FakeBoard::Pin::Driven : mode == INPUT_PULLDOWN ? FakeBoard::Pin::PulledDown : mode == INPUT_PULLUP ? FakeBoard::Pin::PulledUp : FakeBoard::Pin::Floating;
}

inline void digitalWrite(uint8_t, uint8_t value) {
  if (board.plain) board.level = value;
}

inline int digitalRead(uint8_t) {
  if (board.pin == FakeBoard::Pin::Driven) return board.level;
  if (board.wiring == Wiring::LowIsOn) return HIGH;  // the buzzer's side pulls harder than the chip's own resistor
  // A pin that nothing pulls reads whatever it picks up. Here it's the wrong answer.
  return board.pin == FakeBoard::Pin::PulledDown ? LOW : HIGH;
}

inline bool ledcAttach(uint8_t, uint32_t frequency, uint8_t bits) {
  board.plain = false;
  board.pin = FakeBoard::Pin::Tone;
  board.playing = {frequency, 0, bits, 0};
  return true;
}

inline bool ledcWrite(uint8_t, uint32_t duty) {
  if (board.pin != FakeBoard::Pin::Tone) return false;
  board.playing.duty = duty;
  return true;
}

inline bool ledcDetach(uint8_t) {
  if (board.pin != FakeBoard::Pin::Tone) return false;
  board.tones.push_back(board.playing);
  board.pin = FakeBoard::Pin::Driven;  // the pin goes back to putting out its level, but isn't a plain pin yet
  return true;
}

inline void delay(uint32_t ms) {
  if (board.pin == FakeBoard::Pin::Tone) board.playing.ms += ms;
}

struct FakeSerial {
  void println(const char*) {}
};
inline FakeSerial Serial;

#include <cstring>
#include <string>

// As much of Arduino's String as letters.h uses.
class String {
 public:
  String() {}
  String(const char* text) : value(text) {}
  String& operator+=(char c) { value += c; return *this; }
  unsigned length() const { return value.size(); }
  const char* c_str() const { return value.c_str(); }
  char operator[](unsigned at) const { return value[at]; }

 private:
  std::string value;
};
