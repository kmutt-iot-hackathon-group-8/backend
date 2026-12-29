// Runs card_link.h on the laptop: which pages the box writes on a card, and which cards it leaves alone.
// The expected bytes follow the NFC Forum's layout for type 2 cards, worked out by hand.
#include <cstdio>
#include <cstring>
#include <string>
#include <vector>
#include "../firmware/nfc-checkin/card_link.h"

using card_link::Plan;
using card_link::Writes;

static const char* const LINK = "https://modtap.oakar.dev/card/abcDEF123456";

// A card from page 3 on, the way the box reads it: 4 bytes about the card, then its data.
struct Card {
  uint8_t memory[card_link::READ_BYTES] = {};
  Card(std::vector<uint8_t> about, std::vector<uint8_t> data) {
    memcpy(memory, about.data(), 4);
    if (!data.empty()) memcpy(memory + 4, data.data(), data.size());
  }
  Plan plan(const char* url, Writes& writes) const { return card_link::plan(memory, sizeof(memory), url, writes); }
  void write(const Writes& writes, int count) {
    for (int i = 0; i < count; i++) memcpy(memory + (writes.list[i].page - 3) * 4, writes.list[i].bytes, 4);
  }
};

// An NTAG213 as it leaves the factory: 144 bytes of data, a note about its lock bytes, then nothing.
static Card ntag() { return Card({0xE1, 0x10, 0x12, 0x00}, {0x01, 0x03, 0xA0, 0x0C, 0x34, 0x03, 0x00, 0xFE}); }
// A small card with 48 bytes of data, set up and empty.
static Card small() { return Card({0xE1, 0x10, 0x06, 0x00}, {0x03, 0x00, 0xFE}); }

static int failed = 0;
static void check(bool right, const char* what) {
  if (!right) printf("failed: %s\n", what), failed = 1;
}

static const char* name(Plan plan) {
  static const char* const NAMES[] = {"Write", "Same", "NotSetUp", "ReadOnly", "HasData", "TooSmall", "Odd"};
  return NAMES[int(plan)];
}

static void refuses(const Card& card, const char* url, Plan why, const char* what) {
  Writes writes;
  Plan got = card.plan(url, writes);
  if (got != why || writes.count != 0) printf("failed: %s (got %s with %d writes)\n", what, name(got), writes.count), failed = 1;
}

static bool page(const Writes& writes, int i, uint8_t number, std::vector<uint8_t> bytes) {
  return i < writes.count && writes.list[i].page == number && memcmp(writes.list[i].bytes, bytes.data(), 4) == 0;
}

static void writesTheLinkOnAnEmptyCard() {
  Card card = ntag();
  Writes writes;
  check(card.plan(LINK, writes) == Plan::Write, "an empty card gets the link");
  check(writes.count == 12, "the link takes 12 page writes on an NTAG213");
  // The length goes in as 0 first and as 0x27 last, so a card pulled away half-way still reads as empty.
  check(page(writes, 0, 5, {0x34, 0x03, 0x00, 0xD1}), "first the page with the length, still 0, and the byte before it kept");
  check(page(writes, 1, 6, {0x01, 0x23, 0x55, 0x04}), "page 6: a link record that starts with https://");
  check(page(writes, 2, 7, {'m', 'o', 'd', 't'}), "page 7");
  check(page(writes, 3, 8, {'a', 'p', '.', 'o'}), "page 8");
  check(page(writes, 4, 9, {'a', 'k', 'a', 'r'}), "page 9");
  check(page(writes, 5, 10, {'.', 'd', 'e', 'v'}), "page 10");
  check(page(writes, 6, 11, {'/', 'c', 'a', 'r'}), "page 11");
  check(page(writes, 7, 12, {'d', '/', 'a', 'b'}), "page 12");
  check(page(writes, 8, 13, {'c', 'D', 'E', 'F'}), "page 13");
  check(page(writes, 9, 14, {'1', '2', '3', '4'}), "page 14");
  check(page(writes, 10, 15, {'5', '6', 0xFE, 0x00}), "page 15: the end mark, and the byte after it kept");
  check(page(writes, 11, 5, {0x34, 0x03, 0x27, 0xD1}), "last the real length");
}

static void aCardThatWasPulledAwayStaysEmpty() {
  Writes writes;
  ntag().plan(LINK, writes);
  for (int done = 1; done < writes.count; done++) {
    Card card = ntag();
    card.write(writes, done);
    Writes again;
    check(card.plan(LINK, again) == Plan::Write, "after part of the writes the card still counts as empty");
  }
}

static void aFinishedCardNeedsNothingMore() {
  for (Card card : {ntag(), small()}) {
    Writes writes;
    check(card.plan(LINK, writes) == Plan::Write, "an empty card gets the link");
    card.write(writes, writes.count);
    refuses(card, LINK, Plan::Same, "a card that already holds this link isn't written again");
    Writes other;
    check(card.plan("https://modtap.oakar.dev/card/zzzzzzzzzzzz", other) == Plan::Write, "a ModTap link can be swapped for a newer ModTap link");
    refuses(card, "https://example.test/card/abcDEF123456", Plan::HasData, "another site's link isn't written over");
  }
}

static void writesAtTheStartOfASmallCard() {
  Card card = small();
  Writes writes;
  check(card.plan(LINK, writes) == Plan::Write, "a small empty card gets the link");
  check(writes.count == 12, "42 bytes from page 4 take 11 pages, and the first one twice");
  check(page(writes, 0, 4, {0x03, 0x00, 0xD1, 0x01}), "small card: first page with length 0");
  check(page(writes, 1, 5, {0x23, 0x55, 0x04, 'm'}), "small card: page 5");
  check(page(writes, 10, 14, {'6', 0xFE, 0x00, 0x00}), "small card: last page");
  check(page(writes, 11, 4, {0x03, 0x27, 0xD1, 0x01}), "small card: the real length last");
}

static void usesTheShortFormForPlainHttp() {
  Card card = small();
  Writes writes;
  check(card.plan("http://192.168.1.20:5173/card/abcDEF123456", writes) == Plan::Write, "a link on the local network is written too");
  check(page(writes, 1, 5, {0x24, 0x55, 0x03, '1'}), "http:// is code 3, and the length counts the rest");
}

static void leavesOtherCardsAlone() {
  refuses(Card({0x00, 0x00, 0x00, 0x00}, {}), LINK, Plan::NotSetUp, "a card that was never set up for data");
  refuses(Card({0xE1, 0x20, 0x12, 0x00}, {0x03, 0x00, 0xFE}), LINK, Plan::NotSetUp, "a layout version the box doesn't know");
  refuses(Card({0xE1, 0x10, 0x12, 0x0F}, {0x03, 0x00, 0xFE}), LINK, Plan::ReadOnly, "a card that's locked against writing");
  refuses(Card({0xE1, 0x10, 0x12, 0x00}, {}), LINK, Plan::NotSetUp, "a card with no place marked for a message");
  refuses(Card({0xE1, 0x10, 0x12, 0x00}, {0x03, 0x00, 0xFE}), "https://modtap.oakar.dev/card/a-code-far-too-long-for-the-part-of-the-card-the-box-reads", Plan::TooSmall,
          "a link longer than the part of the card the box reads");
  refuses(small(), "https://modtap.oakar.dev/card/abcDEF1234567890abcd", Plan::TooSmall, "a link that doesn't fit a small card");

  // 03 0B: a message of 11 bytes, here the text "hello" in English.
  refuses(Card({0xE1, 0x10, 0x12, 0x00}, {0x03, 0x0B, 0xD1, 0x01, 0x07, 0x54, 0x02, 'e', 'n', 'h', 'e', 'l', 'l', 'o', 0xFE}), LINK, Plan::HasData, "a card with a text on it");
  // A link to another site.
  refuses(Card({0xE1, 0x10, 0x12, 0x00}, {0x03, 0x11, 0xD1, 0x01, 0x0D, 0x55, 0x04, 'e', 'x', 'a', 'm', 'p', 'l', 'e', '.', 't', 'e', 's', 't', 0xFE}), LINK, Plan::HasData,
          "a card with another link on it");
  // FD: somebody's own data, in front of an empty message.
  refuses(Card({0xE1, 0x10, 0x12, 0x00}, {0xFD, 0x02, 0xAA, 0xBB, 0x03, 0x00, 0xFE}), LINK, Plan::HasData, "a card with someone's own data on it");
  // 01 03 60 10 02: lock bytes at byte 24, where the link would go.
  refuses(Card({0xE1, 0x10, 0x12, 0x00}, {0x01, 0x03, 0x60, 0x10, 0x02, 0x03, 0x00, 0xFE}), LINK, Plan::Odd, "a card whose lock bytes sit where the link would go");
  // 02 03 80 04 02: 4 kept bytes at byte 32.
  refuses(Card({0xE1, 0x10, 0x12, 0x00}, {0x02, 0x03, 0x80, 0x04, 0x02, 0x03, 0x00, 0xFE}), LINK, Plan::Odd, "a card whose kept bytes sit where the link would go");
}

static void neverTouchesTheFirstPages() {
  for (Card card : {ntag(), small()}) {
    Writes writes;
    card.plan(LINK, writes);
    for (int i = 0; i < writes.count; i++) check(writes.list[i].page >= 4, "pages 0 to 3 hold the card's number, its locks and its set-up");
  }
}

int main() {
  writesTheLinkOnAnEmptyCard();
  aCardThatWasPulledAwayStaysEmpty();
  aFinishedCardNeedsNothingMore();
  writesAtTheStartOfASmallCard();
  usesTheShortFormForPlainHttp();
  leavesOtherCardsAlone();
  neverTouchesTheFirstPages();
  return failed;
}
