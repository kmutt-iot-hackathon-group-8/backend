// Runs letters.h on the laptop: which names the box can write, and whether its fonts really hold them.
#include <cstdio>
#include "../firmware/nfc-checkin/letters.h"

static bool has(const uint8_t* font, uint32_t c) {
  auto word = [&](int at) { return uint32_t(font[at]) << 24 | uint32_t(font[at + 1]) << 16 | uint32_t(font[at + 2]) << 8 | font[at + 3]; };
  for (uint32_t i = 0; i < word(0); i++)
    if (word(24 + 28 * i) == c) return true;
  return false;
}

static int failed = 0;
static void writes(const char* name, bool can) {
  bool did = strcmp(letters::readable(name).c_str(), can ? name : "") == 0;
  if (!did) printf("%s: expected it to be %s\n", name, can ? "written" : "left out"), failed = 1;
}

int main() {
  for (const char* name : {"Mali", "Zoë", "สมชาย ใจดี", "Łukasz", "Michał Šimek", "Ayşe Yıldız", "Nguyễn Thị Hương", "Đặng Ơn"}) writes(name, true);
  for (const char* name : {"王小明", "မောင်", "Дмитрий", "हिन्दी"}) writes(name, false);
  const uint8_t* fonts[] = {FONT_BIG, FONT_HEAD, FONT_TEXT, FONT_SMALL};
  for (uint32_t c = 32; c < 0x10000; c++) {
    if (!letters::known(c)) continue;
    // The big font only draws fixed English headings, so it holds plain English letters.
    for (int f = c < 127 ? 0 : 1; f < 4; f++)
      if (!has(fonts[f], c)) printf("font %d has no U+%04X\n", f, c), failed = 1;
  }
  return failed;
}
