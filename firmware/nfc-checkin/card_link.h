#pragma once
#include <stdint.h>
#include <string.h>

// Works out what to write on a card so that a phone opens a link when it reads the card.
// Only NFC Forum type 2 cards (NTAG, Ultralight) that are set up for a message and hold none get one.
namespace card_link {

enum class Plan : uint8_t { Write, Same, NotSetUp, ReadOnly, HasData, TooSmall, Odd };

// The box reads a card from FIRST_PAGE on: 4 bytes about the card, then its data.
static constexpr int PAGE = 4, FIRST_PAGE = 3, READ_BYTES = 64, DATA_AT = (FIRST_PAGE + 1) * PAGE;

struct PageWrite {
  uint8_t page;
  uint8_t bytes[PAGE];
};

struct Writes {
  static constexpr int MAX = READ_BYTES / PAGE;
  PageWrite list[MAX];
  int count = 0;
};

// The message a phone reads: one record that holds the link. Returns its length, or -1 when it doesn't fit.
// `fixed` is how much of it every link of the same site starts with.
inline int message(const char* url, uint8_t* out, int room, int& fixed) {
  uint8_t start = 0;
  if (!strncmp(url, "https://", 8)) start = 4, url += 8;
  else if (!strncmp(url, "http://", 7)) start = 3, url += 7;
  int rest = strlen(url);
  if (rest + 5 > room) return -1;
  const uint8_t head[] = {0xD1, 0x01, uint8_t(rest + 1), 0x55, start};
  memcpy(out, head, 5);
  memcpy(out + 5, url, rest);
  const char* slash = strrchr(url, '/');
  fixed = 5 + (slash ? int(slash + 1 - url) : rest);
  return rest + 5;
}

// `memory` is what the box read, `length` bytes from FIRST_PAGE on. Anything but Write leaves `out` empty.
inline Plan plan(const uint8_t* memory, int length, const char* url, Writes& out) {
  out.count = 0;
  if (length > READ_BYTES) length = READ_BYTES;
  if (length < 2 * PAGE || memory[0] != 0xE1 || memory[1] >> 4 != 1) return Plan::NotSetUp;
  if (memory[3] != 0x00) return Plan::ReadOnly;
  const uint8_t* data = memory + PAGE;
  int size = memory[2] * 8, read = (length - PAGE) / PAGE * PAGE;
  if (size > read) size = read;

  // Some cards keep bytes for themselves in the middle of the data, and say where.
  int keptFrom = -1;
  int at = 0;
  while (at < size && data[at] != 0x03) {
    uint8_t kind = data[at];
    if (kind == 0x00) {
      at++;
    } else if (kind == 0x01 || kind == 0x02) {
      if (at + 5 > size || data[at + 1] != 3) return Plan::Odd;
      int from = (data[at + 2] >> 4) * (1 << (data[at + 4] & 0x0F)) + (data[at + 2] & 0x0F);
      if (keptFrom == -1 || from < keptFrom) keptFrom = from;
      at += 5;
    } else {
      return kind == 0xFE ? Plan::NotSetUp : Plan::HasData;
    }
  }
  if (at + 2 > size) return Plan::NotSetUp;

  uint8_t record[READ_BYTES];
  int fixed = 0, wants = message(url, record, sizeof(record), fixed), has = data[at + 1];
  const uint8_t* old = data + at + 2;
  if (has) {
    // Only a link to the same site, and nothing else next to it, may be replaced.
    bool ours = wants > 0 && has >= fixed && at + 2 + fixed <= size && old[2] == has - 4 && !memcmp(old, record, 2) && !memcmp(old + 3, record + 3, fixed - 3);
    if (!ours) return Plan::HasData;
  }
  // The message sits between its mark with the length, and an end mark.
  int end = at + 2 + wants;
  if (wants < 0 || end + 1 > size) return Plan::TooSmall;
  if (has == wants && !memcmp(old, record, wants)) return Plan::Same;
  int first = (DATA_AT + at) / PAGE, last = (DATA_AT + end) / PAGE, lengthPage = (DATA_AT + at + 1) / PAGE;
  if (keptFrom != -1 && keptFrom >= DATA_AT && keptFrom < (last + 1) * PAGE) return Plan::Odd;

  uint8_t image[READ_BYTES];
  memcpy(image, memory, length);
  uint8_t* fresh = image + PAGE + at;
  fresh[0] = 0x03;
  fresh[1] = 0;
  memcpy(fresh + 2, record, wants);
  fresh[2 + wants] = 0xFE;
  auto add = [&](int page) {
    PageWrite& write = out.list[out.count++];
    write.page = page;
    memcpy(write.bytes, image + (page - FIRST_PAGE) * PAGE, PAGE);
  };
  // The length is 0 until everything else is on the card, so a card that's pulled away early reads as empty.
  add(lengthPage);
  for (int page = first; page <= last; page++)
    if (page != lengthPage) add(page);
  fresh[1] = wants;
  add(lengthPage);
  return Plan::Write;
}

}  // namespace card_link
