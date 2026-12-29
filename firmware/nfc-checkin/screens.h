#pragma once
#include "letters.h"
#include "mod.h"
#include "server_link.h"
#include "touch_pad.h"
#include <TFT_eSPI.h>
#include <qrcode.h>

// Every screen the box shows, 320 by 240. Mod stands behind a counter with the words on it. Her part
// is redrawn all the time from a task of its own, the rest only when it changes.
class Screens {
 public:
  // Drawing into a canvas is for taking pictures of the screens.
  explicit Screens(TFT_eSPI& tft, TFT_eSprite* canvas = nullptr) : tft_(tft), canvas_(canvas) {}

  // Drawing comes last, after the main program and the touch panel. A slow picture must never hold them up.
  static constexpr int DRAWING_PRIORITY = 1, PROGRAM_PRIORITY = 2, TOUCH_PRIORITY = 3;
  static constexpr uint32_t FRAME_MS = 30;

  void begin() {
    lock_ = xSemaphoreCreateMutex();
    if (!mod_.begin()) Serial.println("[screen] not enough memory for Mod");
    tft_.setSwapBytes(false);
    paint(now_, 0, 320);
  }

  void startTask() {
    xTaskCreatePinnedToCore([](void* self) {
      uint32_t last = millis();
      for (;;) {
        uint32_t now = millis();
        static_cast<Screens*>(self)->tick(min(0.08f, (now - last) / 1000.0f));
        last = now;
        uint32_t spent = millis() - now;
        vTaskDelay(pdMS_TO_TICKS(spent < FRAME_MS ? FRAME_MS - spent : 1));
      }
    }, "screen", 8192, this, DRAWING_PRIORITY, nullptr, 1);
  }

  // Moves everything on by this much time.
  void tick(float seconds) {
    Hold hold(lock_);
    if (view_ == View::Still) return;
    mod_.move(seconds);
    if (view_ == View::Corner) {
      if (glow_ > 0 && (glow_ -= seconds) <= 0) codeEdge(LINE);
      mod_.drawSmall(now_.scene, now_.shape, [&](int y, int lines, uint16_t* pixels) {
        lines = min(lines, smallEnd_ - smallAt_.y - y);
        if (lines > 0) push(smallAt_.x, smallAt_.y + y, Mod::SMALL_WIDTH, lines, pixels);
      });
      return;
    }
    float before = reach_;
    if (flooding_) {
      floodAge_ += seconds;
      float t = min(1.0f, floodAge_ / 0.27f);
      reach_ = FAR * (1 - (1 - t) * (1 - t));
      floodRing(before, reach_);
    }
    mod_.draw({now_.scene, now_.shape}, {next_.scene, next_.shape}, flooding_ ? reach_ : 0, FLOOD_Y, [&](int y, uint16_t* pixels) { push(MOD_X, y, Mod::WIDTH, Mod::STRIP, pixels); });
    if (flooding_ && reach_ >= FAR) {
      flooding_ = false;
      now_ = next_;
    }
    if (!flooding_ && fade_ < FADE_STEPS) words(++fade_);
  }

  void touchMod(const Point& at) {
    Hold hold(lock_);
    mod_.touch(at.x - MOD_X, at.y);
  }
  void holdMod() {
    Hold hold(lock_);
    mod_.hold();
  }

  // A press just outside still counts, because the rows are close together and fingers are wide.
  struct Area {
    int x, y, w, h;
    bool has(const Point& at) const { return at.x >= x - 1 && at.x < x + w + 1 && at.y >= y - 1 && at.y < y + h + 2; }
  };
  // The case covers the edge of the panel, so a finger only gets to about 16..295 across and 27..211 down.
  static constexpr Area CORNER = {244, 0, 76, 58}, BACK = {0, 0, 60, 58}, NO_CARD = {60, 186, 200, 54}, MOD = {70, 20, 180, 130};
  static constexpr Area PREVIOUS = {0, 182, 130, 58}, NEXT = {190, 182, 130, 58}, KEEP = {14, 156, 142, 46}, STOP = {164, 156, 142, 46};
  static constexpr int ROWS_PER_PAGE = 3, MENU_ROWS = 5;
  static constexpr Area eventRow(int i) { return {8, 58 + i * 41, 304, 39}; }
  // The last two share a row.
  static constexpr Area menuRow(int i) { return i < 3 ? Area{8, 60 + i * 38, 304, 35} : i == 3 ? Area{8, 174, 160, 35} : Area{172, 174, 140, 35}; }

  void ready(const ServerState& state) {
    Hold hold(lock_);
    bool inUse = state.event[0];
    mod_.become(inUse ? Shape::Circle : Shape::Square, 68);
    mod_.feel(film::Waiting);
    Words next = {"Tap your card", inUse ? title(state.event) : String("to set up this box for your event"), "No card?"};
    next.corner = Corner::Gear;
    play(PEACH, next);
  }

  void connecting(bool wifi) {
    Hold hold(lock_);
    mod_.become(Shape::Circle, 62);
    mod_.feel(film::Asleep, Bits::Sleep);
    play(DUSK, {"Waking up...", wifi ? "Looking for the server" : "Looking for Wi-Fi"});
  }

  void busy(const char* what) {
    Hold hold(lock_);
    mod_.ripple(230);
    mod_.become(Shape::Cookie, 68, 2.4f);
    mod_.feel(film::Curious);
    play(PEACH, {what});
  }

  void unlock() {
    Hold hold(lock_);
    mod_.become(Shape::Clover, 66, 0.5f);
    mod_.feel(film::Waiting);
    Words next = {"Organiser's card", "Tap a card of the person who set up this box"};
    next.corner = Corner::Close;
    play(MINT, next);
  }

  void result(const Reply& reply) {
    String name = letters::readable(reply.name);
    String event = letters::readable(reply.event);
    switch (reply.answer) {
      case Answer::CheckedIn:
        return good(GREEN, film::Happy, greet("Welcome", name), event.length() ? "You're checked in to " + event : String("You're checked in"));
      case Answer::AlreadyCheckedIn:
        return good(BLUE, film::Wink, greet("Hi again", name), "You're already checked in");
      case Answer::NoEvent:
        return sorry(BUTTER, "This event is over", "Tap again to set up this box for your event");
      case Answer::NotYours:
        return sorry(BUTTER, "No event right now", "Only this box's owner can set it up");
      case Answer::InUse:
        return sorry(BUTTER, "This box is in use", (event.length() ? "For " + event + " until " : String("Until ")) + reply.when);
      case Answer::Picked:
        if (reply.event[0]) return good(GREEN, film::Sparkle, "All set!", event.length() ? "Guests can now tap in to " + event : String("Guests can tap their cards now"));
        return good(BLUE, film::Wink, "This box is free", "Tap a card to set it up again");
      default:
        if (reply.problem[0]) return sorry(ROSE, "That didn't work", reply.problem);
        return sorry(ROSE, reply.ask == Ask::Scan ? "Not checked in" : "That didn't work", "The server didn't answer. Please try again.");
    }
  }

  void claimed(const char* who, const char* where, bool hasCard) {
    String name = letters::readable(who);
    String event = letters::readable(where);
    good(GREEN, film::Happy, greet("Welcome", name),
         hasCard ? String("You're checked in. From now on, just tap your card.") : event.length() ? "You're checked in to " + event : String("You're checked in"));
  }

  void readerLost() { sorry(ROSE, "Card reader stopped", "Trying again. If this stays, unplug the box for 10 seconds."); }
  void blocked() { sorry(ROSE, "This box is turned off", "Ask the person you got it from"); }

  void menu(const Reply& reply, bool quiet, const String& wifi) {
    Hold hold(lock_);
    list(PEACH, "Settings", menuRow(0).y);
    const char* labels[MENU_ROWS] = {reply.current ? "Change event" : "Choose an event", "Stop using this box", "Change Wi-Fi", quiet ? "Sound is off" : "Sound is on", "Card links"};
    const Icon icons[MENU_ROWS] = {Icon::Calendar, Icon::Stop, Icon::Wifi, quiet ? Icon::Quiet : Icon::Sound, Icon::Card};
    const uint16_t colors[MENU_ROWS] = {LEAF, BERRY, SKY, HONEY, TEAL};
    for (int i = 0; i < MENU_ROWS; i++) {
      bool off = i == 1 && !reply.current;
      Area row = menuRow(i);
      card(row, LINE, PEACH.scene);
      icon(icons[i], row.x + 24, row.y + row.h / 2, off ? EDGE : colors[i]);
      text(labels[i], row.x + 48, row.y + 18, FONT_TEXT, off ? SOFT : INK, WHITE, ML_DATUM);
      if (i == 2) text(fit(wifi, 120, FONT_SMALL), row.x + row.w - 12, row.y + 18, FONT_SMALL, SOFT, WHITE, MR_DATUM);
    }
  }

  void cardLink() {
    Hold hold(lock_);
    mod_.become(Shape::Clover, 66, 0.5f);
    mod_.feel(film::Waiting);
    Words next = {"Hold a card here", "An empty card gets a link that opens ModTap on a phone"};
    next.corner = Corner::Close;
    play(MINT, next);
  }
  void cardWriting() { busy("Keep the card still"); }
  void cardReady() { good(GREEN, film::Happy, "Card is ready", "A phone that reads it opens ModTap"); }
  void cardNotEmpty() { sorry(BUTTER, "This card isn't empty", "ModTap only writes on empty cards"); }
  void cardCantLink() { sorry(BUTTER, "Can't write this card", "A link needs an empty NTAG card or sticker"); }
  void cardInUse() { sorry(BUTTER, "This card is in use", "It's already someone's card"); }
  void cardMoved() { sorry(BUTTER, "Card moved away", "Hold it on the box until it's done"); }

  void askStop() {
    Hold hold(lock_);
    list(PEACH, "Stop using it?", 60, true);
    card({8, 60, 304, 84}, LINE, PEACH.scene);
    paragraph("Guests can't check in here until you set up the box again.", 160, 102, 260, FONT_TEXT, INK, WHITE, 3);
    pill("Keep using", KEEP, FONT_TEXT, PEACH.scene);
    pill("Stop", STOP, FONT_TEXT, PEACH.scene, BERRY);
  }

  void events(const Reply& reply, int page, bool canGoBack) {
    Hold hold(lock_);
    list(DUSK, "Which event?", eventRow(0).y, canGoBack);
    const uint16_t colors[ROWS_PER_PAGE] = {LEAF, HONEY, SKY};
    for (int i = 0; i < ROWS_PER_PAGE && page * ROWS_PER_PAGE + i < reply.count; i++) {
      const EventRow& event = reply.events[page * ROWS_PER_PAGE + i];
      Area row = eventRow(i);
      bool current = event.id == reply.current;
      card(row, LINE, DUSK.scene);
      icon(Icon::Calendar, row.x + 24, row.y + row.h / 2, colors[i]);
      text(fit(title(event.title), current ? 174 : 240, FONT_TEXT), row.x + 48, row.y + 13, FONT_TEXT, INK, WHITE, ML_DATUM);
      text(event.when, row.x + 48, row.y + 29, FONT_SMALL, SOFT, WHITE, ML_DATUM);
      if (current) pill("In use", {row.x + row.w - 70, row.y + 9, 60, 21}, FONT_SMALL, WHITE);
    }
    int pages = (reply.count + ROWS_PER_PAGE - 1) / ROWS_PER_PAGE;
    if (pages < 2) return;
    if (page > 0) pill("Previous", {14, 186, 96, 36}, FONT_TEXT, DUSK.scene);
    text(String(page + 1) + " of " + pages, 160, 205, FONT_SMALL, INK, DUSK.scene);
    if (page < pages - 1) pill("Next", {210, 186, 96, 36}, FONT_TEXT, DUSK.scene);
  }

  // The pressed row lights up at once, before the answer comes.
  void press(const Area& row) {
    Hold hold(lock_);
    for (int i = 0; i < 3; i++) tft_.drawRoundRect(row.x + i, row.y + i, row.w - 2 * i, row.h - 2 * i, 14 - i, TEAL);
  }

  void dot(const Point& at, int number) {
    Hold hold(lock_);
    still(MINT);
    text(number == 0 ? "Touch the dot" : "And this one", 160, 112, FONT_HEAD, INK, MINT.scene);
    if (number == 0) text("This sets up the touch screen", 160, 142, FONT_SMALL, INK, MINT.scene);
    tft_.fillSmoothCircle(at.x, at.y, 13, TEAL, MINT.scene);
    tft_.fillSmoothCircle(at.x, at.y, 4, PAGE, TEAL);
  }

  void newCard(const char* url) { code(PEACH, url, "New card!", "Scan once to sign up. After that, just tap."); }
  void phoneCheckIn(const char* url) { code(MINT, url, "No card?", "Scan to check in with your phone"); }
  void phoneSetup(const char* url) { code(BLUE, url, "Set up", "Scan to pick your event on your phone"); }
  void noEvents(const char* url) { code(BUTTER, url, "No events", "Scan to make your first one"); }

  void wifiInvite(const char* name, const char* password, bool canClose) {
    Hold hold(lock_);
    codePanel(DUSK, (String("WIFI:T:WPA;S:") + name + ";P:" + password + ";;").c_str(), canClose);
    text("Step 1 of 2", SIDE, 66, FONT_SMALL, SOFT, DUSK.scene);
    paragraph("Scan with your phone to join the box", SIDE, 106, 92, FONT_SMALL, INK, DUSK.scene, 4);
    text("Or join", SIDE, 158, FONT_SMALL, SOFT, DUSK.scene);
    text(name, SIDE, 174, FONT_SMALL, INK, DUSK.scene);
    text("Password", SIDE, 200, FONT_SMALL, SOFT, DUSK.scene);
    text(password, SIDE, 216, FONT_SMALL, INK, DUSK.scene);
  }
  void wifiChoose(bool canClose) {
    Hold hold(lock_);
    codePanel(MINT, "http://192.168.4.1", canClose);
    text("Step 2 of 2", SIDE, 66, FONT_SMALL, SOFT, MINT.scene);
    paragraph("Pick your Wi-Fi on your phone", SIDE, 98, 92, FONT_SMALL, INK, MINT.scene, 3);
    paragraph("No page? Scan this", SIDE, 144, 92, FONT_SMALL, SOFT, MINT.scene, 2);
    smallMod(SIDE - Mod::SMALL_WIDTH / 2, 240 - Mod::SMALL_HEIGHT, 240);
  }
  void wifiJoining(const char* name) { busy((String("Trying ") + letters::readable(name)).c_str()); }
  void wifiJoined(const char* name) { good(GREEN, film::Happy, "Connected!", "The box is on " + letters::readable(name)); }
  void wifiFailed(const char* why) { sorry(BUTTER, "Not connected", why); }

  // For a card or a press that changes nothing on the page. On a code page she winks and the code's edge lights up.
  void nod() {
    Hold hold(lock_);
    if (view_ != View::Corner) {
      mod_.squash(-2.6f);
      mod_.ripple(200);
      return;
    }
    mod_.notice();
    if (!isCode_) return;
    glow_ = 0.9f;
    codeEdge(TEAL);
  }

 private:
  enum class Corner : uint8_t { None, Gear, Close };
  enum class Icon : uint8_t { Calendar, Stop, Wifi, Sound, Quiet, Card };
  enum class View : uint8_t { Still, Scene, Corner };
  struct Theme {
    uint16_t scene, shape, counter;
  };
  struct Words {
    String heading, detail, link;
    Corner corner = Corner::None;
    Words() {}
    Words(const String& h, const String& d = "", const String& l = "") : heading(h), detail(d), link(l) {}
  };
  class Hold {
   public:
    explicit Hold(SemaphoreHandle_t lock) : lock_(lock) { xSemaphoreTake(lock_, portMAX_DELAY); }
    ~Hold() { xSemaphoreGive(lock_); }

   private:
    SemaphoreHandle_t lock_;
  };


  static constexpr int MOD_X = (320 - Mod::WIDTH) / 2, COUNTER_Y = Mod::HEIGHT, FLOOD_Y = 92, SIDE = 273, FADE_STEPS = 5;
  static constexpr float FAR = 226;
  static constexpr uint16_t WHITE = 0xFFFF, PAGE = rgb(0xFFFAF5), INK = rgb(0x4A272B), SOFT = rgb(0x79504F), LINE = rgb(0xAD5F5C), EDGE = rgb(0xF0D3C6), TEAL = rgb(0x1F6B70);
  static constexpr uint16_t LEAF = rgb(0x4DB08F), BERRY = rgb(0xE8686E), SKY = rgb(0x5B97E0), HONEY = rgb(0xF0A03C);
  static constexpr Theme PEACH = {rgb(0xFFDCC0), rgb(0xFFF1E2), PAGE}, DUSK = {rgb(0xCDC5E6), rgb(0xE6E1F5), rgb(0xF6F3FC)}, MINT = {rgb(0xBFEBDD), rgb(0xE4F8F1), PAGE};
  static constexpr Theme GREEN = {rgb(0x7ADBB2), rgb(0xC4F3DD), rgb(0xE6FAF0)}, BLUE = {rgb(0x9CC6F5), rgb(0xD0E5FD), rgb(0xECF5FF)};
  static constexpr Theme BUTTER = {rgb(0xFFD36B), rgb(0xFFEBB3), rgb(0xFFF7DE)}, ROSE = {rgb(0xF59A9E), rgb(0xFFD0CF), rgb(0xFFEFED)};

  void good(const Theme& theme, film::Clip clip, const String& heading, const String& detail) {
    Hold hold(lock_);
    bool party = clip != film::Wink;
    mod_.ripple(-260);
    mod_.become(party ? Shape::Cookie : Shape::Clover, 70, 0.6f);
    mod_.feel(clip, party ? Bits::Confetti : Bits::Stars);
    mod_.squash(party ? 3.4f : 1.6f);
    play(theme, {heading, detail});
  }

  void sorry(const Theme& theme, const String& heading, const String& detail) {
    Hold hold(lock_);
    bool broken = &theme == &ROSE;
    mod_.ripple(160);
    if (broken) mod_.shake();
    mod_.become(Shape::Square, 64);
    mod_.feel(broken ? film::Dizzy : film::Sorry);
    play(theme, {heading, detail});
  }

  void push(int x, int y, int w, int h, uint16_t* pixels) {
    if (canvas_) canvas_->pushImage(x, y, w, h, pixels);
    else tft_.pushImage(x, y, w, h, pixels);
  }

  // Floods the screen with the new colours from where Mod is, then the words fade in.
  void play(const Theme& theme, const Words& words) {
    if (view_ == View::Scene && !flooding_ && theme.scene == now_.scene) {
      tft_.fillRect(0, COUNTER_Y + 2, 320, 240 - COUNTER_Y - 2, theme.counter);
      tft_.fillRect(320 - (320 - Mod::WIDTH) / 2, 0, (320 - Mod::WIDTH) / 2, COUNTER_Y, theme.scene);
    } else {
      if (flooding_) now_ = next_;
      flooding_ = true;
      floodAge_ = reach_ = 0;
    }
    next_ = theme;
    words_ = words;
    fade_ = 0;
    view_ = View::Scene;
  }

  // A plain page, without the counter.
  void still(const Theme& theme) {
    view_ = View::Still;
    isCode_ = false;
    glow_ = 0;
    flooding_ = false;
    now_ = next_ = {theme.scene, theme.shape, theme.scene};
    tft_.fillRect(0, 0, 320, 240, theme.scene);
  }

  // A small Mod at (x, y), cut off at `end`.
  void smallMod(int x, int y, int end) {
    mod_.feel(film::Waiting);
    smallAt_ = {x, y};
    smallEnd_ = end;
    view_ = View::Corner;
  }

  // A page with rows. Mod looks over the first one.
  void list(const Theme& theme, const char* heading, int rows, bool canGoBack = false) {
    still(theme);
    if (canGoBack) {
      tft_.fillSmoothCircle(32, 32, 17, TEAL, theme.scene);
      tft_.drawWideLine(36, 25, 28, 32, 4, WHITE, TEAL);
      tft_.drawWideLine(28, 32, 36, 39, 4, WHITE, TEAL);
    }
    text(heading, canGoBack ? 58 : 14, 34, canGoBack ? FONT_TEXT : FONT_HEAD, INK, theme.scene, ML_DATUM);
    cross(284, 34, INK, theme.scene);
    smallMod(180, 0, rows);
  }

  static uint16_t colorAt(const Theme& theme, int y) { return y < COUNTER_Y ? theme.scene : y < COUNTER_Y + 2 ? LINE : theme.counter; }

  void paint(const Theme& theme, int x, int w) {
    for (int y = 0; y < 240; y++) tft_.drawFastHLine(x, y, w, colorAt(theme, y));
  }

  void floodRing(float from, float to) {
    tft_.startWrite();
    for (int y = 0; y < 240; y++) {
      float dy = y + 0.5f - FLOOD_Y;
      int inner = from > fabsf(dy) ? (int)sqrtf(from * from - dy * dy) : 0;
      int outer = to > fabsf(dy) ? (int)sqrtf(to * to - dy * dy) : 0;
      // Mod's own picture already covers the middle.
      if (y < COUNTER_Y) inner = max(inner, Mod::WIDTH / 2);
      outer = min(outer, 160);
      if (outer <= inner) continue;
      tft_.drawFastHLine(160 - outer, y, outer - inner, colorAt(next_, y));
      tft_.drawFastHLine(160 + inner, y, outer - inner, colorAt(next_, y));
    }
    tft_.endWrite();
  }

  void words(int step) {
    auto faded = [&](uint16_t color, uint16_t back) { return mix(back, color, 32 * step / FADE_STEPS); };
    uint16_t back = now_.counter;
    bool roomy = words_.link.length() == 0, big = !roomy;
    paragraph(words_.heading, 160, big ? 175 : words_.detail.length() ? 172 : 194, 308, big ? FONT_BIG : FONT_HEAD, faded(INK, back), back, 1);
    if (words_.detail.length()) paragraph(words_.detail, 160, roomy ? 210 : 203, 300, FONT_TEXT, faded(SOFT, back), back, roomy ? 2 : 1);
    if (words_.link.length()) {
      text(words_.link, 160, 226, FONT_SMALL, faded(TEAL, back), back);
      int width = tft_.textWidth(words_.link);
      tft_.drawFastHLine(160 - width / 2, 236, width, faded(TEAL, back));
    }
    if (words_.corner == Corner::Close) cross(284, 34, faded(INK, now_.scene), now_.scene);
    if (words_.corner == Corner::Gear) gear(284, 34, faded(INK, now_.scene), now_.scene);
  }

  // A name that doesn't fit is left out, so the greeting is never cut in the middle.
  String greet(const char* hello, const String& name) {
    String whole = String(hello) + ", " + name + "!";
    useFont(FONT_HEAD);
    return name.length() && tft_.textWidth(whole) <= 308 ? whole : String(hello) + "!";
  }

  static String title(const char* raw) {
    String name = letters::readable(raw);
    return name.length() ? name : String("Event in another language");
  }

  void useFont(const uint8_t* font) {
    if (font == font_) return;
    font_ = font;
    tft_.loadFont(font);
  }

  void text(const String& line, int x, int y, const uint8_t* font, uint16_t color, uint16_t back, uint8_t datum = MC_DATUM) {
    useFont(font);
    tft_.setTextDatum(datum);
    tft_.setTextColor(color, back);
    tft_.drawString(line, x, y);
  }

  String fit(String words, int width, const uint8_t* font) {
    useFont(font);
    if (tft_.textWidth(words) <= width) return words;
    while (words.length() && tft_.textWidth(words + "...") > width) words.remove(letters::cut(words, words.length() - 1));
    words.trim();
    return words + "...";
  }

  // Centres the text on (x, y), wrapped to the width. What doesn't fit ends in "...".
  void paragraph(const String& words, int x, int y, int width, const uint8_t* font, uint16_t color, uint16_t back, int maxLines) {
    useFont(font);
    std::vector<String> lines(1);
    int from = 0, end = words.length();
    while (from < end) {
      int space = words.indexOf(' ', from);
      if (space == -1) space = end;
      String word = words.substring(from, space), longer = lines.back().length() ? lines.back() + " " + word : word;
      from = space + 1;
      if (tft_.textWidth(longer) <= width) {
        lines.back() = longer;
        continue;
      }
      // Thai has no spaces between words, so a long run of letters is cut where the line ends.
      if (tft_.textWidth(word) > width) {
        int part = longer.length();
        while (part > 0 && tft_.textWidth(longer.substring(0, part)) > width) part = letters::cut(longer, part - 1);
        if (part > 0 && (int)lines.size() < maxLines) {
          from -= longer.length() - part + 1;
          lines.back() = longer.substring(0, part);
          lines.push_back("");
          continue;
        }
        lines.back() = longer;
        break;
      }
      if ((int)lines.size() < maxLines) {
        lines.push_back(word);
      } else {
        lines.back() += "...";
        break;
      }
    }
    int step = tft_.fontHeight() + 1, top = y - step * ((int)lines.size() - 1) / 2;
    for (size_t i = 0; i < lines.size(); i++) text(fit(lines[i], width, font), x, top + step * i, font, color, back);
  }

  void card(const Area& row, uint16_t edge, uint16_t back) {
    tft_.fillSmoothRoundRect(row.x, row.y, row.w, row.h, 14, edge, back);
    tft_.fillSmoothRoundRect(row.x + 2, row.y + 2, row.w - 4, row.h - 4, 12, WHITE, edge);
  }

  void pill(const char* label, const Area& at, const uint8_t* font, uint16_t back, uint16_t color = TEAL) {
    tft_.fillSmoothRoundRect(at.x, at.y, at.w, at.h, at.h / 2 - 1, color, back);
    text(label, at.x + at.w / 2, at.y + at.h / 2 + 1, font, WHITE, color);
  }

  // A white drawing on a coloured circle.
  void icon(Icon kind, int x, int y, uint16_t color) {
    tft_.fillSmoothCircle(x, y, 13, color, WHITE);
    if (kind == Icon::Calendar) {
      tft_.fillRoundRect(x - 7, y - 5, 14, 12, 2, WHITE);
      tft_.fillRect(x - 4, y - 8, 2, 4, WHITE);
      tft_.fillRect(x + 2, y - 8, 2, 4, WHITE);
      tft_.fillRect(x - 5, y - 2, 10, 2, color);
      tft_.fillRect(x + 1, y + 2, 3, 3, color);
    } else if (kind == Icon::Stop) {
      tft_.fillRoundRect(x - 5, y - 5, 11, 11, 2, WHITE);
    } else if (kind == Icon::Wifi) {
      tft_.fillSmoothCircle(x, y + 5, 2, WHITE, color);
      tft_.drawSmoothArc(x, y + 5, 8, 6, 135, 225, WHITE, color);
      tft_.drawSmoothArc(x, y + 5, 13, 11, 135, 225, WHITE, color);
    } else if (kind == Icon::Card) {
      tft_.fillRoundRect(x - 8, y - 6, 17, 12, 2, WHITE);
      tft_.fillRect(x - 5, y - 3, 4, 4, color);
      tft_.fillRect(x - 5, y + 3, 11, 1, color);
    } else {
      tft_.fillRect(x - 8, y - 3, 4, 7, WHITE);
      tft_.fillTriangle(x - 6, y, x + 1, y - 7, x + 1, y + 7, WHITE);
      if (kind == Icon::Sound) {
        tft_.drawSmoothArc(x, y, 7, 5, 225, 315, WHITE, color);
      } else {
        tft_.drawWideLine(x + 4, y - 3, x + 9, y + 3, 2, WHITE, color);
        tft_.drawWideLine(x + 9, y - 3, x + 4, y + 3, 2, WHITE, color);
      }
    }
  }

  void gear(int x, int y, uint16_t color, uint16_t back) {
    for (int i = 0; i < 8; i++) {
      float angle = i * PI / 4;
      tft_.drawWideLine(x + cosf(angle) * 6, y + sinf(angle) * 6, x + cosf(angle) * 10, y + sinf(angle) * 10, 4, color, back);
    }
    tft_.fillSmoothCircle(x, y, 8, color, back);
    tft_.fillSmoothCircle(x, y, 3, back, color);
  }

  void cross(int x, int y, uint16_t color, uint16_t back) {
    tft_.drawWideLine(x - 7, y - 7, x + 7, y + 7, 3, color, back);
    tft_.drawWideLine(x + 7, y - 7, x - 7, y + 7, 3, color, back);
  }

  void code(const Theme& theme, const char* url, const char* heading, const char* what) {
    Hold hold(lock_);
    codePanel(theme, url, true);
    text(heading, SIDE, 66, FONT_TEXT, INK, theme.scene);
    paragraph(what, SIDE, 114, 90, FONT_SMALL, INK, theme.scene, 4);
    smallMod(SIDE - Mod::SMALL_WIDTH / 2, 240 - Mod::SMALL_HEIGHT, 240);
  }

  // Phones need a light margin around the code, so it sits on a white card.
  void codePanel(const Theme& theme, const char* content, bool canClose) {
    still(theme);
    card(CODE, LINE, theme.scene);
    isCode_ = true;
    static TFT_eSPI* target;
    target = &tft_;
    esp_qrcode_config_t config = ESP_QRCODE_CONFIG_DEFAULT();
    config.display_func = [](esp_qrcode_handle_t code) {
      int size = esp_qrcode_get_size(code);
      int scale = PANEL_SIZE / (size + 7);
      int left = (PANEL_SIZE - size * scale) / 2, top = (240 - size * scale) / 2;
      for (int y = 0; y < size; y++) {
        for (int x = 0; x < size; x++) {
          if (esp_qrcode_get_module(code, x, y)) target->fillRect(left + x * scale, top + y * scale, scale, scale, TFT_BLACK);
        }
      }
    };
    esp_qrcode_generate(&config, content);
    if (canClose) cross(284, 34, INK, theme.scene);
  }

  void codeEdge(uint16_t color) {
    for (int i = 0; i < 3; i++) tft_.drawRoundRect(CODE.x + i, CODE.y + i, CODE.w - 2 * i, CODE.h - 2 * i, 14 - i, i == 2 && color == LINE ? WHITE : color);
  }

  static constexpr int PANEL_SIZE = 226;
  static constexpr Area CODE = {6, 13, 214, 214};
  TFT_eSPI& tft_;
  TFT_eSprite* canvas_;
  SemaphoreHandle_t lock_ = nullptr;
  Mod mod_;
  Words words_;
  const uint8_t* font_ = nullptr;
  Theme now_ = DUSK, next_ = DUSK;
  View view_ = View::Still;
  Point smallAt_ = {};
  int smallEnd_ = 240;
  bool flooding_ = false, isCode_ = false;
  float glow_ = 0;
  float reach_ = 0, floodAge_ = 0;
  int fade_ = FADE_STEPS;
};
