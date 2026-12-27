#pragma once
#include "film.h"  // TODO(techdebt): The box is almost out of program space
// TFT_eSPI hides the FS name that WebServer needs, so FS comes first.
#include <FS.h>

#include <TFT_eSPI.h>
#include <algorithm>
#include <math.h>

// Every picture takes thousands of small steps, so this file is built for speed instead of size.
#pragma GCC push_options
#pragma GCC optimize("O2")

// The screen shows light colours almost white, so every colour is deepened (about v to the power 2.2).
// frontend/design/pack.py does the same to Mod's own colours.
constexpr uint32_t deep(uint32_t v) { return (v * v * (4 * 255 + v) + 5 * 255 * 255 / 2) / (5 * 255 * 255); }
constexpr uint16_t rgb(uint32_t hex) { return ((deep(hex >> 16 & 255) & 0xF8) << 8) | ((deep(hex >> 8 & 255) & 0xFC) << 3) | (deep(hex & 255) >> 3); }
static_assert(rgb(0xFFFFFF) == 0xFFFF && rgb(0) == 0);
constexpr uint16_t swapped(uint16_t c) { return (c >> 8) | (c << 8); }
// share: 0 keeps the back, 32 covers it.
inline uint16_t mix(uint16_t back, uint16_t front, uint32_t share) {
  uint32_t b = (back | ((uint32_t)back << 16)) & 0x07E0F81F, f = (front | ((uint32_t)front << 16)) & 0x07E0F81F;
  b = (b + (((f - b) * share) >> 5)) & 0x07E0F81F;
  return b | (b >> 16);
}

enum class Shape : uint8_t { Circle, Square, Clover, Cookie };
enum class Bits : uint8_t { None, Hearts, Stars, Sleep, Confetti };

// Mod in front of a soft shape that keeps turning into other shapes. She's a film of the website's
// Mod, pulled and squashed line by line on springs. The shape's outline is a ring of points on
// springs, each pulled by its neighbours.
class Mod {
 public:
  static constexpr int WIDTH = 200, HEIGHT = film::HEIGHT, STRIP = 10, SMALL_WIDTH = film::WIDTH / 2, SMALL_HEIGHT = film::HEIGHT / 2;

  bool begin() {
    pixels_ = (uint8_t*)malloc(film::WIDTH * film::HEIGHT);
    for (float& r : radius_) r = 4;
    return pixels_ != nullptr;
  }

  void feel(film::Clip clip, Bits bits = Bits::None) {
    if (clip_ == clip && bits_ == bits) return;
    clip_ = clip;
    bits_ = bits;
    reactUntil_ = 0;
    age_ = 0;
    squash(-2.2f);
  }
  void become(Shape shape, float size, float spin = 0) {
    shape_ = shape;
    size_ = size;
    spin_ = spin;
    // Every shape looks the same after a quarter turn, so it only turns the rest of the way back.
    if (spin == 0) turn_ = remainderf(turn_, PI / 2);
  }
  // Below zero presses her flat, above zero pulls her up.
  void squash(float force) { squashSpeed_ += force; }
  void shake() { swaySpeed_ += 260; }
  // The shape gets pressed like jelly.
  void ripple(float force) {
    for (int i = 0; i < POINTS; i++) speed_[i] += force * (fabsf(cosf(i * STEP)) - fabsf(sinf(i * STEP)) * 1.4f);
  }
  // What she does depends on where she's touched. x and y are inside her picture.
  void touch(int x, int y) {
    bool wasHead = onHead_ && reactUntil_ && reactAge_ < 0.7f;
    onHead_ = false;
    if (clip_ == film::Asleep) {
      // She wakes with a start. The film of her sleeping begins with her getting drowsy again.
      onHead_ = y <= 66;
      react(film::Surprised, Bits::None, 1.4f, 3.2f);
    } else if (x < 62 && y > 112) {
      swaySpeed_ += 200;
      react(film::Pout, Bits::None, 1.8f, 1.8f);  // her tail
    } else if (x > 132 && y > 96) react(film::Sparkle, Bits::Stars, 1.8f, 3.0f);  // high five
    else if (y > 120) react(film::Laughing, Bits::Hearts, 1.8f, -3.0f);           // ticklish
    else if (abs(x - 104) < 13 && abs(y - 96) < 11) react(film::Surprised, Bits::None, 1.2f, -2.4f);  // her nose
    else if (y > 66) react(film::Shy, Bits::None, 2.2f, -1.0f);                  // her cheeks
    else {
      onHead_ = true;
      // Quick taps leave each face time to be seen.
      if (wasHead) return squash(-0.6f);
      const HeadTap& tap = nextHeadTap();
      react(tap.clip, tap.bits, tap.seconds, tap.force);
    }
  }
  // While the finger stays. On her head that's a pat.
  void hold() {
    if (onHead_ && reactClip_ != film::Petted) react(film::Petted, Bits::Hearts, 1.2f, -1.6f);
    if (reactUntil_) reactUntil_ = max(reactUntil_, clock_ + 0.7f);
  }

  void move(float seconds) {
    clock_ += seconds;
    age_ += seconds;
    reactAge_ += seconds;
    if (reactUntil_ && clock_ > reactUntil_) {
      reactUntil_ = 0;
      age_ = 0;
      squash(1.6f);
    }
    if (clock_ > nextHop_) {
      nextHop_ = clock_ + 5 + (int)(clock_ * 7) % 4;
      if (clip_ != film::Asleep) squash(-1.3f);
    }
    turn_ = spin_ == 0 ? turn_ * expf(-seconds * 7) : turn_ + spin_ * seconds;
    // Small steps keep the springs steady when a frame comes late.
    int steps = max(1, (int)ceilf(seconds / 0.006f));
    float dt = seconds / steps, goal[POINTS];
    for (int i = 0; i < POINTS; i++) goal[i] = size_ * outline(shape_, i * STEP - turn_) * (1 + 0.025f * sinf(clock_ * 2.1f + i * STEP * 2));
    for (int s = 0; s < steps; s++) {
      squashSpeed_ += (-squash_ * 260 - squashSpeed_ * 12) * dt;
      squash_ += squashSpeed_ * dt;
      swaySpeed_ += (-sway_ * 420 - swaySpeed_ * 9) * dt;
      sway_ += swaySpeed_ * dt;
      float pull[POINTS];
      for (int i = 0; i < POINTS; i++) {
        float side = radius_[(i + 1) % POINTS] + radius_[(i + POINTS - 1) % POINTS] - 2 * radius_[i];
        pull[i] = (goal[i] - radius_[i]) * 190 + side * 420 - speed_[i] * 11;
      }
      for (int i = 0; i < POINTS; i++) {
        speed_[i] += pull[i] * dt;
        radius_[i] = constrain(radius_[i] + speed_[i] * dt, 1.0f, HEIGHT / 2 + 10.0f);
      }
    }
  }

  struct Colors {
    uint16_t scene, shape;
  };

  // Gives the picture in strips from the top. Inside `reach` of (WIDTH / 2, floodY) the new colours already show.
  template <typename Push>
  void draw(Colors before, Colors after, float reach, int floodY, Push push) {
    unpack();
    trace(WIDTH / 2, HEIGHT / 2 + 6);
    scatter();
    uint16_t* strip = strip_;
    for (int y = 0; y < HEIGHT; y++) {
      uint16_t* row = strip + (y % STRIP) * WIDTH;
      float dy = y + 0.5f - floodY;
      int half = reach > fabsf(dy) ? min((int)sqrtf(reach * reach - dy * dy), WIDTH / 2) : 0;
      int from = WIDTH / 2 - half, to = WIDTH / 2 + half;
      for (int x = 0; x < WIDTH; x++) row[x] = x >= from && x < to ? after.scene : before.scene;
      shapeRow(y, row, before, after, from, to);
      modRow(y, row);
      bitsRow(y, row);
      for (int x = 0; x < WIDTH; x++) row[x] = swapped(row[x]);
      if (y % STRIP == STRIP - 1) push(y - STRIP + 1, strip);
    }
  }

  // Half her size, on a pale circle, for the pages with a list or a code.
  template <typename Push>
  void drawSmall(uint16_t page, uint16_t circle, Push push) {
    unpack();
    for (int y = 0; y < SMALL_HEIGHT; y++) {
      uint16_t* row = strip_ + (y % STRIP) * SMALL_WIDTH;
      const uint8_t* a = pixels_ + y * 2 * film::WIDTH;
      const uint8_t* b = a + film::WIDTH;
      for (int x = 0; x < SMALL_WIDTH; x++) {
        float edge = 35 - hypotf(x + 0.5f - SMALL_WIDTH / 2, y + 0.5f - 41);
        uint16_t back = mix(page, circle, constrain((int)(edge * 32), 0, 32));
        uint16_t top = mix(over(back, a[x * 2]), over(back, a[x * 2 + 1]), 16), low = mix(over(back, b[x * 2]), over(back, b[x * 2 + 1]), 16);
        row[x] = swapped(mix(top, low, 16));
      }
      int lines = y % STRIP + 1;
      if (lines == STRIP || y == SMALL_HEIGHT - 1) push(y - lines + 1, lines, strip_);
    }
  }

 private:
  void react(film::Clip clip, Bits bits, float seconds, float force) {
    if (!reactUntil_ || clip != reactClip_) reactAge_ = 0;
    reactClip_ = clip;
    reactBits_ = bits;
    reactUntil_ = clock_ + seconds;
    squash(force);
    ripple(constrain(-force * 60, -160.0f, 160.0f));
  }

  struct HeadTap {
    film::Clip clip;
    Bits bits;
    float seconds, force;
  };
  // Goes through all of them in a random order, then starts over with another order.
  const HeadTap& nextHeadTap() {
    static constexpr int COUNT = 7;
    static const HeadTap TAPS[COUNT] = {
        {film::Shy, Bits::Hearts, 2.4f, -0.9f},  {film::Happy, Bits::Hearts, 1.9f, 1.6f},   {film::Wink, Bits::Stars, 1.6f, 0.9f},    {film::Laughing, Bits::None, 1.8f, -1.2f},
        {film::Curious, Bits::None, 1.8f, 0.9f}, {film::Smug, Bits::Stars, 2.1f, 1.1f}, {film::Sparkle, Bits::Stars, 1.8f, 1.6f},
    };
    static uint8_t left[COUNT], count = 0, last = COUNT;
    if (count == 0) {
      for (; count < COUNT; count++) left[count] = count;
    }
    int at = random(count);
    if (left[at] == last) at = (at + 1) % count;
    last = left[at];
    left[at] = left[--count];
    return TAPS[last];
  }

  static constexpr int POINTS = 64, FINE = 2, MOST_CROSSINGS = 6, MOST_BITS = 14;
  static constexpr float STEP = 2 * PI / POINTS;
  static constexpr int LEFT = (WIDTH - film::WIDTH) / 2, WAIST = 82;  // where her body stands in the film

  struct Speck {
    float x, y;
    uint8_t share, bit;  // bit: which small picture, or PAPER
    uint16_t color;
  };
  static constexpr uint8_t PAPER = 255;

  static float outline(Shape shape, float angle) {
    switch (shape) {
      case Shape::Square: {
        float c = fabsf(cosf(angle + PI / 4)), s = fabsf(sinf(angle + PI / 4));
        return 0.98f / powf(powf(c, 4) + powf(s, 4), 0.25f);
      }
      case Shape::Clover: return 1.0f + 0.13f * cosf(4 * angle);
      case Shape::Cookie: return 1.03f + 0.06f * cosf(12 * angle);
      default: return 1.04f;
    }
  }

  static uint16_t over(uint16_t back, uint8_t index) {
    return film::COVER[index] == 32 ? film::COLORS[index] : film::COVER[index] ? mix(back, film::COLORS[index], film::COVER[index]) : back;
  }

  // The picture for this moment: once through, then back and forth over the later part.
  int frameNow() const {
    film::Clip clip = reactUntil_ ? reactClip_ : clip_;
    int first = film::FIRST[clip], count = film::FIRST[clip + 1] - first;
    int at = (reactUntil_ ? reactAge_ : age_) * film::FPS;
    if (at >= count) {
      int swing = count - 1 - (clip == film::Asleep ? count / 2 : count / 3), part = (at - count + 1) % (2 * swing);
      at = count - 1 - (part < swing ? part : 2 * swing - part);
    }
    return first + at;
  }

  // See design/pack.py for the steps a picture is stored in.
  void unpack() {
    int frame = frameNow();
    if (frame == unpacked_ || !pixels_) return;
    unpacked_ = frame;
    const uint8_t* in = film::DATA + film::STARTS[frame];
    uint8_t *out = pixels_, *end = pixels_ + film::WIDTH * film::HEIGHT;
    while (out < end) {
      uint8_t step = *in++;
      int count = step < 0x80 ? step + 1 : step < 0xC0 ? (step & 63) + 2 : (step & 63) + 1;
      if (step < 0x80) {
        for (; count; count--, out++) *out = out - pixels_ < film::WIDTH ? 0 : out[-film::WIDTH];
      } else if (step < 0xC0) {
        memset(out, *in++, count);
        out += count;
      } else {
        memcpy(out, in, count);
        in += count;
        out += count;
      }
    }
  }

  void modRow(int y, uint16_t* row) {
    if (!pixels_) return;
    float squash = fabsf(squash_) < 0.004f ? 0 : constrain(squash_, -0.28f, 0.28f), sway = fabsf(sway_) < 0.4f ? 0 : sway_;
    float height = HEIGHT - y - 0.5f;
    int line = HEIGHT - 1 - (int)(height / (1 + squash));
    if (line < 0) return;
    // She gets wider as she gets shorter, and bends more towards the top.
    float wide = 1 - squash * 0.7f, bend = sway * height / HEIGHT;
    int step = 65536 / wide, at = (WAIST + 0.5f - (LEFT + WAIST + bend) / wide) * 65536;
    const uint8_t* from = pixels_ + line * film::WIDTH;
    for (int x = 0; x < WIDTH; x++, at += step) {
      int u = at >> 16;
      if (u >= 0 && u < film::WIDTH && from[u]) row[x] = over(row[x], from[u]);
    }
  }

  void trace(float cx, float cy) {
    memset(crossings_, 0, sizeof(crossings_));
    float px[POINTS], py[POINTS];
    for (int i = 0; i < POINTS; i++) {
      px[i] = cx + radius_[i] * cosf(i * STEP);
      py[i] = (cy + radius_[i] * sinf(i * STEP)) * FINE;
    }
    for (int i = 0; i < POINTS; i++) {
      int j = (i + 1) % POINTS;
      float x0 = px[i], y0 = py[i], x1 = px[j], y1 = py[j];
      if (y0 > y1) {
        std::swap(x0, x1);
        std::swap(y0, y1);
      }
      int first = max(0, (int)ceilf(y0 - 0.5f)), last = min(HEIGHT * FINE - 1, (int)ceilf(y1 - 0.5f) - 1);
      for (int line = first; line <= last; line++) {
        if (crossings_[line] < MOST_CROSSINGS) crossing_[line][crossings_[line]++] = x0 + (x1 - x0) * (line + 0.5f - y0) / (y1 - y0);
      }
    }
  }

  void shapeRow(int y, uint16_t* row, Colors before, Colors after, int from, int to) {
    float cover[WIDTH + 1] = {};
    int low = WIDTH, high = -1;
    for (int s = 0; s < FINE; s++) {
      int line = y * FINE + s, count = crossings_[line];
      float* at = crossing_[line];
      std::sort(at, at + count);
      for (int i = 0; i + 1 < count; i += 2) {
        float left = constrain(at[i], 0.0f, (float)WIDTH), right = constrain(at[i + 1], 0.0f, (float)WIDTH);
        if (right <= left) continue;
        int first = (int)left, last = min((int)right, WIDTH - 1);
        low = min(low, first);
        high = max(high, last);
        if (first == last) {
          cover[first] += right - left;
          continue;
        }
        cover[first] += first + 1 - left;
        for (int x = first + 1; x < last; x++) cover[x] += 1;
        cover[last] += right - last;
      }
    }
    for (int x = low; x <= high; x++) {
      int share = cover[x] * (32.0f / FINE) + 0.5f;
      if (share > 0) row[x] = mix(row[x], x >= from && x < to ? after.shape : before.shape, min(share, 32));
    }
  }

  void scatter() {
    specks_ = 0;
    Bits bits = reactUntil_ ? reactBits_ : bits_;
    float t = reactUntil_ ? reactAge_ : age_;
    auto add = [&](float x, float y, float share, uint8_t bit, uint16_t color = 0) {
      if (specks_ < MOST_BITS && share > 0.03f) speck_[specks_++] = {x, y, (uint8_t)(min(share, 1.0f) * 32), bit, color};
    };
    if (bits == Bits::Hearts || bits == Bits::Stars) {
      for (int i = 0; i < 5; i++) {
        float p = t * 0.5f - i * 0.2f;
        if (p < 0) continue;
        p = fmodf(p, 1);
        add((i % 2 ? 176 : 24) + sinf(p * 6 + i) * 12, 108 - p * 100, sinf(p * PI) * 1.4f, bits == Bits::Hearts ? film::Heart : film::Star);
      }
    } else if (bits == Bits::Sleep) {
      for (int i = 0; i < 2; i++) {
        float p = (t - 1.2f) * 0.4f - i * 0.5f;
        if (p < 0) continue;
        p = fmodf(p, 1);
        add(156 + p * 24, 46 - p * 34, sinf(p * PI) * 1.4f, film::Zed);
      }
    } else if (bits == Bits::Confetti && t < 2.4f) {
      static const uint16_t PAPERS[] = {rgb(0xF48A94), rgb(0xF7C94F), rgb(0x3F9EA0), rgb(0xFFFFFF), rgb(0x8DB8EE)};
      for (int i = 0; i < MOST_BITS; i++) {
        // Two bursts beside her, so nothing covers her face.
        float way = i % 2 ? 1 : -1, spread = i * 37 % 45, up = 150 + i * 53 % 90;
        add(100 + way * (62 + spread * (1 - expf(-t * 3)) + sinf(t * 5 + i) * 3), 96 - up * t + 150 * t * t, (2.4f - t) * 1.5f, PAPER, PAPERS[i % 5]);
      }
    }
  }

  void bitsRow(int y, uint16_t* row) {
    for (int i = 0; i < specks_; i++) {
      const Speck& speck = speck_[i];
      int size = speck.bit == PAPER ? 6 : film::BIT, line = y - (int)speck.y + size / 2, left = (int)speck.x - size / 2;
      if (line < 0 || line >= size) continue;
      for (int u = 0; u < size; u++) {
        int x = left + u;
        if (x < 0 || x >= WIDTH) continue;
        if (speck.bit == PAPER) {
          // Paper turns over as it falls.
          if (abs(line - 3) < 1 + 2 * fabsf(sinf(clock_ * 7 + i))) row[x] = mix(row[x], speck.color, speck.share);
          continue;
        }
        uint8_t index = film::BITS[speck.bit][line * film::BIT + u];
        if (index) row[x] = mix(row[x], film::COLORS[index], film::COVER[index] * speck.share >> 5);
      }
    }
  }

  uint8_t* pixels_ = nullptr;
  uint16_t strip_[WIDTH * STRIP];
  int unpacked_ = -1;
  float radius_[POINTS] = {}, speed_[POINTS] = {};
  uint8_t crossings_[HEIGHT * FINE];
  float crossing_[HEIGHT * FINE][MOST_CROSSINGS];
  Speck speck_[MOST_BITS];
  int specks_ = 0;
  bool onHead_ = false;
  film::Clip clip_ = film::Asleep, reactClip_ = film::Petted;
  Bits bits_ = Bits::None, reactBits_ = Bits::None;
  Shape shape_ = Shape::Circle;
  float size_ = 40, spin_ = 0, turn_ = 0, clock_ = 0, age_ = 0, reactAge_ = 0, reactUntil_ = 0, nextHop_ = 4;
  float squash_ = 0, squashSpeed_ = 0, sway_ = 0, swaySpeed_ = 0;
};
#pragma GCC pop_options
