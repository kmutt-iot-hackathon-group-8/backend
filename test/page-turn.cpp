// Runs page_turn.h on the laptop: the growing circle that carries one page of the box's screen over the last.
#include <cstdio>
#include <vector>
#include "../firmware/nfc-checkin/page_turn.h"

static int failed = 0;
static void check(bool right, const char* what) {
  if (!right) printf("failed: %s\n", what), failed = 1;
}

// Paints the rings of a whole turn the way the box does, and counts how often each dot gets painted.
static std::vector<int> paint(int cx, int cy, int steps) {
  std::vector<int> painted(page_turn::WIDTH * page_turn::HEIGHT, 0);
  float far = page_turn::farthest(cx, cy), before = 0;
  for (int step = 1; step <= steps; step++) {
    float reach = far * page_turn::eased(float(step) / steps);
    for (int y = 0; y < page_turn::HEIGHT; y++) {
      page_turn::Piece pieces[2];
      int count = page_turn::ring(cx, cy, before, reach, y, pieces);
      for (int i = 0; i < count; i++) {
        check(pieces[i].from >= 0 && pieces[i].to <= page_turn::WIDTH && pieces[i].from < pieces[i].to, "a piece lies on the screen and isn't empty");
        for (int x = pieces[i].from; x < pieces[i].to; x++) painted[y * page_turn::WIDTH + x]++;
      }
    }
    before = reach;
  }
  return painted;
}

int main() {
  // From the middle, from the places Mod stands on list and code pages, and from the corners.
  const int places[][2] = {{160, 92}, {219, 30}, {273, 203}, {0, 0}, {319, 239}, {319, 0}, {0, 239}};
  for (auto& place : places) {
    for (int steps : {1, 6, 9, 14}) {
      std::vector<int> painted = paint(place[0], place[1], steps);
      int missed = 0, twice = 0;
      for (int count : painted) missed += count == 0, twice += count > 1;
      if (missed || twice) printf("failed: from (%d, %d) in %d steps, %d dots stay from the old page and %d are painted twice\n", place[0], place[1], steps, missed, twice), failed = 1;
    }
  }

  check(page_turn::eased(0) == 0 && page_turn::eased(1) == 1, "a turn starts at nothing and ends with the whole screen");
  check(page_turn::eased(0.5f) > 0.5f, "the circle starts fast and slows down");
  float last = 0;
  for (int i = 1; i <= 20; i++) {
    check(page_turn::eased(i / 20.0f) > last, "the circle only grows");
    last = page_turn::eased(i / 20.0f);
  }
  check(page_turn::eased(3) == 1 && page_turn::eased(-1) == 0, "time outside the turn doesn't count");

  check(page_turn::half(10, 0) == 10 && page_turn::half(10, 6) == 8 && page_turn::half(10, -6) == 8, "a circle of 10 is 8 wide to each side, 6 rows from its middle");
  check(page_turn::half(10, 10) == 0 && page_turn::half(10, 40) == 0 && page_turn::half(0, 0) == 0, "rows the circle hasn't reached get nothing");

  // The rows of a page come in bands. Only what touches a band is drawn into it.
  check(page_turn::bands(30) == 8 && page_turn::bands(40) == 6 && page_turn::bands(32) == 8, "the bands cover all 240 rows");
  check(page_turn::touches(60, 95, 60, 90) && page_turn::touches(60, 95, 90, 120) && !page_turn::touches(60, 95, 30, 60) && !page_turn::touches(60, 95, 95, 120), "a row from 60 to 95 is in the bands that hold some of it");
  return failed;
}
