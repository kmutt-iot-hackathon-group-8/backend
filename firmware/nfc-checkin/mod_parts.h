#pragma once
#include <stdint.h>

enum class Part : uint8_t { Head, Cheek, Nose, Tummy, Hand, Tail };

// The faces a touch can bring. mod.h has the film for each.
enum class Face : uint8_t { Happy, Wink, Curious, Smug, Shy, Pout, Laughing, Sparkle, Surprised };
constexpr Face HEAD_FACES[] = {Face::Happy, Face::Wink, Face::Curious, Face::Smug};
// In the order of Part, after Head.
constexpr Face PART_FACES[] = {Face::Shy, Face::Surprised, Face::Laughing, Face::Sparkle, Face::Pout};

// Which part of Mod is at this place in her picture.
constexpr Part partAt(int x, int y) {
  if (x < 74 && y > 116) return Part::Tail;
  if (x > 130 && y > 94) return Part::Hand;
  if (y > 109) return Part::Tummy;
  if (x > 92 && x < 116 && y > 77 && y < 97) return Part::Nose;
  return y > 75 ? Part::Cheek : Part::Head;  // her fringe ends at her eyes
}
