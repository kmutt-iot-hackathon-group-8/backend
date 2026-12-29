#pragma once
#include <math.h>

// A new page comes in as a circle that grows from where Mod stands, over whatever was there.
// This works out which dots each step of that circle paints, so none is left over and none is painted twice.
namespace page_turn {

constexpr int WIDTH = 320, HEIGHT = 240;

// How far the circle has come, for a time from 0 to 1. It starts fast and slows down.
inline float eased(float time) {
  if (time <= 0) return 0;
  if (time >= 1) return 1;
  return 1 - (1 - time) * (1 - time);
}

// Half the width of a circle of this reach, on a row `dy` away from its middle.
inline int half(float reach, float dy) { return reach > fabsf(dy) ? (int)sqrtf(reach * reach - dy * dy) : 0; }

// A reach that covers the whole screen from (cx, cy).
inline float farthest(int cx, int cy) {
  int across = cx > WIDTH - cx ? cx : WIDTH - cx, down = cy > HEIGHT - cy ? cy : HEIGHT - cy;
  return sqrtf((across + 1.0f) * (across + 1.0f) + (down + 1.0f) * (down + 1.0f));
}

struct Piece {
  int from, to;
};

// The parts of row y that lie between the circle as it was and as it is now. Returns how many there are, up to 2.
inline int ring(int cx, int cy, float before, float reach, int y, Piece* pieces) {
  float dy = y + 0.5f - cy;
  int inner = half(before, dy), outer = half(reach, dy), count = 0;
  if (outer <= inner) return 0;
  const int sides[2][2] = {{cx - outer, cx - inner}, {cx + inner, cx + outer}};
  for (auto& side : sides) {
    int from = side[0] < 0 ? 0 : side[0], to = side[1] > WIDTH ? WIDTH : side[1];
    if (from < to) pieces[count++] = {from, to};
  }
  return count;
}

// What's on a page is drawn in bands of a few rows, each one whole before it shows.
constexpr int bands(int height) { return (HEIGHT + height - 1) / height; }
constexpr bool touches(int top, int bottom, int bandTop, int bandEnd) { return top < bandEnd && bottom > bandTop; }

}  // namespace page_turn
