#pragma once
#include "fonts.h"  // TODO(techdebt): The box only knows Thai and Latin letters
#include <Arduino.h>

// Text on the box can be Latin (Vietnamese too) or Thai, so a letter can take up to three bytes.
namespace letters {

inline int length(char first) { return (first & 0x80) == 0 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : 4; }

inline uint32_t code(const char* at) {
  int size = length(*at);
  uint32_t value = size == 1 ? *at : *at & (0x7F >> size);
  for (int i = 1; i < size; i++) {
    if ((at[i] & 0xC0) != 0x80) return 0;
    value = value << 6 | (at[i] & 0x3F);
  }
  return value;
}

inline bool known(uint32_t c) {
  return (c >= 32 && c < 127) || (c > 160 && c < 0x17F) || c == 0x1A0 || c == 0x1A1 || c == 0x1AF || c == 0x1B0 ||
         (c >= 0x1EA0 && c <= 0x1EF9) || (c >= 0xE01 && c <= 0xE3A) || (c >= 0xE3F && c <= 0xE5B) || c == 0x2018 || c == 0x2019 || c == 0x201C || c == 0x201D || c == 0x2026;
}

// Vowel signs and tone marks that sit on the letter before them, or need the letter after them.
inline bool staysWithPrevious(uint32_t c) { return c == 0xE30 || c == 0xE31 || c == 0xE32 || (c >= 0xE33 && c <= 0xE3A) || c == 0xE45 || c == 0xE46 || (c >= 0xE47 && c <= 0xE4E); }
inline bool staysWithNext(uint32_t c) { return c >= 0xE40 && c <= 0xE44; }

// Empty when the box can't write it. A letter cut off at the end is dropped.
inline String readable(const char* raw) {
  String out;
  int end = strlen(raw);
  for (int i = 0; i < end;) {
    int size = length(raw[i]);
    if (i + size > end) break;
    if (!known(code(raw + i))) return "";
    for (int j = 0; j < size; j++) out += raw[i + j];
    i += size;
  }
  return out;
}

// The last place up to `at` where the text can be cut.
inline int cut(const String& text, int at) {
  for (; at > 0; at--) {
    if ((text[at] & 0xC0) == 0x80) continue;
    if (at < (int)text.length() && staysWithPrevious(code(text.c_str() + at))) continue;
    int before = at - 1;
    while (before > 0 && (text[before] & 0xC0) == 0x80) before--;
    if (!staysWithNext(code(text.c_str() + before))) return at;
  }
  return 0;
}

}  // namespace letters
