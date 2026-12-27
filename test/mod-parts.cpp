// Which part of Mod a touch lands on. Places are read off her picture (film.h), 200 by 150.
#include "../firmware/nfc-checkin/mod_parts.h"
#include <cstdio>

int main() {
  struct Case {
    int x, y;
    Part part;
    const char* where;
  };
  const Case CASES[] = {
      {103, 57, Part::Head, "hair"},         {101, 52, Part::Head, "hair"},        {123, 70, Part::Head, "fringe above her eye"},
      {119, 71, Part::Head, "fringe"},       {120, 72, Part::Head, "fringe"},      {105, 69, Part::Head, "red strand"},
      {128, 65, Part::Head, "fringe"},       {116, 68, Part::Head, "fringe"},      {104, 14, Part::Head, "loose strand on top"},
      {73, 15, Part::Head, "feeler"},        {60, 55, Part::Head, "side of the hood"},
      {82, 91, Part::Cheek, "left cheek"},   {125, 91, Part::Cheek, "right cheek"},
      {104, 84, Part::Nose, "nose"},         {104, 91, Part::Nose, "between nose and mouth"},
      {104, 143, Part::Tummy, "tummy"},      {150, 108, Part::Hand, "card"},       {148, 122, Part::Hand, "hand"},
      {46, 124, Part::Tail, "tip of the tail"}, {58, 134, Part::Tail, "tail"},     {70, 140, Part::Tail, "tail at her side"},
      {62, 124, Part::Tail, "upper edge of the tail"},
  };
  int wrong = 0;
  for (const Case& c : CASES) {
    if (partAt(c.x, c.y) == c.part) continue;
    printf("%s at %d, %d is taken for part %d\n", c.where, c.x, c.y, (int)partAt(c.x, c.y));
    wrong++;
  }
  // Her head keeps its own faces.
  for (Face head : HEAD_FACES) {
    for (Face other : PART_FACES) {
      if (head != other) continue;
      printf("face %d is played for her head and for another part\n", (int)head);
      wrong++;
    }
  }
  return wrong != 0;
}
