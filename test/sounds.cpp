// The buzzer is silent between sounds whichever way it's wired, and every sound still plays.
#include "../firmware/nfc-checkin/sounds.h"
#include <cstdio>

int wrong = 0;

void check(bool right, const char* wiring, const char* what) {
  if (right) return;
  printf("%s: %s\n", wiring, what);
  wrong++;
}

bool played(size_t index, uint32_t frequency, uint32_t ms) {
  if (board.tones.size() <= index) return false;
  const Tone& tone = board.tones[index];
  return tone.frequency == frequency && tone.ms == ms && tone.bits == 10 && tone.duty == 20;
}

void run(Wiring wiring, const char* name) {
  board = {};
  board.wiring = wiring;
  Sounds sounds(19);

  sounds.begin();
  check(!board.buzzerPowered(), name, "the buzzer is powered after the start, before any sound");

  sounds.ok();
  check(played(0, 2000, 80), name, "ok isn't 2000 Hz for 80 ms");
  check(!board.buzzerPowered(), name, "the buzzer stays powered after ok");

  sounds.attention();
  check(played(1, 700, 120), name, "attention isn't 700 Hz for 120 ms");
  check(!board.buzzerPowered(), name, "the buzzer stays powered after attention");

  sounds.readyOnce();
  sounds.readyOnce();
  check(board.tones.size() == 3 && played(2, 2000, 80), name, "the ready sound doesn't play exactly once");
  check(!board.buzzerPowered(), name, "the buzzer stays powered after the ready sound");

  sounds.setQuiet(true);
  sounds.ok();
  sounds.attention();
  check(board.tones.size() == 3, name, "a sound plays while sound is off");
  check(!board.buzzerPowered(), name, "the buzzer is powered while sound is off");

  sounds.setQuiet(false);
  sounds.ok();
  check(board.tones.size() == 4, name, "no sound after sound is turned on again");
  check(!board.buzzerPowered(), name, "the buzzer stays powered after sound is turned on again");
}

int main() {
  run(Wiring::LowIsOff, "a buzzer that a low pin switches off");
  run(Wiring::LowIsOn, "a buzzer that a low pin switches on");
  return wrong != 0;
}
