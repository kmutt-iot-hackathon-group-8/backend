// TODO(techdebt): Nothing tests the box's program
#include "card_reader.h"
#include "screens.h"
#include "secrets.h"
#include "server_link.h"
#include "sounds.h"
#include "touch_pad.h"
#include "wifi_link.h"
#include <Preferences.h>
#include <SPI.h>
#include <TFT_eSPI.h>

const int BUZZER = 19, NFC_SDA = 21, NFC_SCL = 22;
const int TOUCH_MOSI = 32, TOUCH_MISO = 39, TOUCH_CLK = 25, TOUCH_CS_PIN = 33;

const uint32_t READER_CHECK_MS = 5000, READER_RETRY_MS = 2000;
const uint32_t RESULT_MS = 2800, PROBLEM_MS = 4000, CODE_MS = 120000, ANSWER_LIMIT_MS = 25000;
const uint32_t SETTINGS_MS = 60000, SETTLE_MS = 350, PAT_MS = 400, WIFI_CHANGE_MS = 120000, DOT_MS = 20000, RECALIBRATE_HOLD_MS = 15000;
const uint32_t CARD_GONE_MS = 900, WRITE_WAIT_MS = 4000;
// The waiting page only comes when an answer takes long, and then it stays long enough to read.
const uint32_t BUSY_AFTER_MS = 500, BUSY_LEAST_MS = 700;
// A shorter loss of the connection than this isn't worth another page.
const uint32_t LOST_MS = 5000;
const uint32_t WIFI_SWITCH_MS = 8000;

TFT_eSPI tft;
SPIClass touchBus(VSPI);
TouchPad pad(TOUCH_CS_PIN);
CardReader reader(NFC_SDA, NFC_SCL);
Sounds sounds(BUZZER);
Screens screens(tft);
WifiLink wifi;
ServerLink server(wifi, SERVER_ADDRESSES, sizeof(SERVER_ADDRESSES) / sizeof(*SERVER_ADDRESSES), DEVICE_KEY);

enum class Mode { Waiting, Asking, Result, ClaimCode, SetupCode, Unlock, Menu, Stopping, Choosing, ReaderLost, Linking, Writing, Linked, Switching };
Mode mode = Mode::Waiting;
uint32_t modeSince = 0, modeLimit = 0, readerCheckedAt = 0, wifiChangeAt = 0, changedAt = 0;
ServerState state = {};
Reply reply = {};
String setupCard, askedCard, linkCard, lastCard;
uint32_t cardSeenAt = 0;
const char* busyWords = nullptr;
uint32_t busyAt = 0, lastOnline = 0;
bool askingAgain = false;
bool wantsMenu = false, quiet = false, petting = false, askedForLink = false, wifiOpening = false;
int page = 0;

enum class Waiting { Ready, FindingServer, FindingWifi, WifiSetup, Blocked };
Waiting shown;
WifiLink::Step shownStep;

void enter(Mode next, uint32_t limit = 0) {
  // A press meant for the page before, or the second half of a double press, must not land on this one.
  if (next != mode) {
    pad.forgetPresses();
    changedAt = millis();
  }
  mode = next;
  askingAgain = false;
  modeSince = millis();
  modeLimit = limit;
  server.hurry(next == Mode::SetupCode || next == Mode::Choosing);
}

Waiting whatToShow() {
  if (wifi.setupOpen()) return Waiting::WifiSetup;
  bool blip = lastOnline != 0 && millis() - lastOnline < LOST_MS;
  if (!wifi.connected() && !blip) return Waiting::FindingWifi;
  if (!state.online && !blip) return Waiting::FindingServer;
  return state.blocked ? Waiting::Blocked : Waiting::Ready;
}

void showWifiSetup() {
  shownStep = wifi.step();
  wifiChangeAt = millis();
  if (shownStep == WifiLink::Step::Invite) screens.wifiInvite(wifi.setupName(), wifi.setupPassword(), wifi.canCancel());
  else if (shownStep == WifiLink::Step::Choose) screens.wifiChoose(wifi.canCancel());
  else if (shownStep == WifiLink::Step::Joining) screens.wifiJoining(wifi.target());
  else if (shownStep == WifiLink::Step::Joined) {
    screens.wifiJoined(wifi.target());
    sounds.ok();
  } else {
    screens.wifiFailed(wifi.trouble());
    sounds.attention();
  }
}

void showWaiting() {
  shown = whatToShow();
  if (shown == Waiting::WifiSetup) showWifiSetup();
  else if (shown == Waiting::Ready) screens.ready(state);
  else if (shown == Waiting::Blocked) screens.blocked();
  else screens.connecting(shown == Waiting::FindingServer);
  enter(Mode::Waiting);
}

void readerLost() {
  Serial.println("[card] reader stopped answering, trying again");
  readerCheckedAt = millis();
  screens.readerLost();
  enter(Mode::ReaderLost);
}

void setUpTouch() {
  bool worked = pad.calibrate([](const Point& at, int number) { screens.dot(at, number); }, DOT_MS);
  Serial.println(worked ? "[touch] ready" : "[touch] not set up");
  if (worked) sounds.ok();
  showWaiting();
}

// A card that stays on the box counts once, until it's been taken away.
String newCard() {
  String card = reader.scan();
  if (card.length() == 0) return "";
  bool isNew = card != lastCard || millis() - cardSeenAt > CARD_GONE_MS;
  lastCard = card;
  cardSeenAt = millis();
  return isNew ? card : "";
}

void waitForAnswer(const char* words) {
  screens.nod();
  busyWords = words;
  busyAt = 0;
  enter(Mode::Asking, ANSWER_LIMIT_MS);
}

// Shows the waiting page once the wait is long. Says whether that page still has to stay.
bool waitingPageStays() {
  if (busyWords && millis() - modeSince > BUSY_AFTER_MS) {
    screens.busy(busyWords);
    busyWords = nullptr;
    busyAt = millis();
  }
  return busyAt && millis() - busyAt < BUSY_LEAST_MS;
}

// Wi-Fi set-up takes a moment to open or to close. The page stays as it is until then.
void switchWifi(bool open) {
  wifi.change(open);
  wifiOpening = open;
  busyWords = "One moment...";
  busyAt = 0;
  enter(Mode::Switching, WIFI_SWITCH_MS);
}

// An empty card is someone who has none with them.
void askSetup(const String& card, bool menu) {
  setupCard = askedCard = card;
  wantsMenu = menu;
  server.setup(card);
  waitForAnswer("One moment...");
}

bool goodAnswer() { return reply.answer == Answer::CheckedIn || reply.answer == Answer::AlreadyCheckedIn || reply.answer == Answer::Picked; }

// The page already shows what this card gets, so it stays until the answer is a different one.
bool cardIsOnScreen(const String& card) {
  return card == askedCard && (mode == Mode::Result || mode == Mode::ClaimCode || mode == Mode::SetupCode);
}

void askAgain(const String& card) {
  if (askingAgain || goodAnswer()) return;
  if (reply.ask == Ask::Scan) server.scan(card);
  else server.setup(card);
  if (mode != Mode::Result) modeSince = millis();
  askingAgain = true;
}

void checkAnswerAgain() {
  static Reply fresh;
  if (!askingAgain || !server.reply(fresh)) return;
  askingAgain = false;
  // Another code means the one on the screen has run out.
  bool same = fresh.answer == reply.answer && !strcmp(fresh.token, reply.token) && fresh.count == reply.count && !strcmp(fresh.event, reply.event) && !strcmp(fresh.problem, reply.problem);
  if (same || fresh.answer == Answer::Failed) return;
  server.watchClaim("");
  reply = fresh;
  showReply();
}

// Cards the organiser hands out get a link, one after another. Only this page writes on a card.
void showLinking() {
  screens.cardLink();
  enter(Mode::Linking, SETTINGS_MS);
}

// A card that's still lying on the box doesn't count as the next one.
void linked(bool good, bool cardIsThere = true) {
  if (good) sounds.ok();
  else sounds.attention();
  if (cardIsThere) cardSeenAt = millis();
  enter(Mode::Linked, good ? RESULT_MS : PROBLEM_MS);
}

void linkThisCard(const String& card) {
  linkCard = card;
  if (!reader.takesLinks()) {
    screens.cardCantLink();
    return linked(false);
  }
  askedForLink = true;
  server.cardLink(card);
  waitForAnswer("One moment...");
}

void showCardLink() {
  askedForLink = false;
  if (reply.answer == Answer::Link && reply.url[0]) {
    screens.cardWriting();
    return enter(Mode::Writing, WRITE_WAIT_MS);
  }
  if (reply.answer == Answer::Linked) screens.cardInUse();
  else screens.result(reply);
  linked(false);
}

void writeLink() {
  CardReader::Link result = reader.writeLink(reply.url);
  bool good = result == CardReader::Link::Written || result == CardReader::Link::Already;
  Serial.println(good ? "[link] card is ready" : result == CardReader::Link::Slipped ? "[link] card slipped" : "[link] card left as it is");
  if (good) screens.cardReady();
  else if (result == CardReader::Link::NotEmpty) screens.cardNotEmpty();
  else if (result == CardReader::Link::CantHold) screens.cardCantLink();
  else screens.cardMoved();
  linked(good);
}

void handleCard(const String& card) {
  Serial.println("[card] read");
  if (cardIsOnScreen(card)) {
    screens.nod();
    if (mode != Mode::Result) sounds.ok();
    return askAgain(card);
  }
  if (mode == Mode::Linking || mode == Mode::Linked) return linkThisCard(card);
  if (whatToShow() != Waiting::Ready || mode == Mode::Menu || mode == Mode::Stopping || mode == Mode::Choosing) return screens.nod();
  server.watchClaim("");
  if (mode == Mode::Unlock) return askSetup(card, true);
  if (state.event[0] == 0) return askSetup(card, false);
  askedCard = card;
  server.scan(card);
  waitForAnswer("Checking...");
}

void showEvents() {
  if (reply.count == 0) {
    screens.noEvents(reply.url);
    return enter(Mode::SetupCode, CODE_MS);
  }
  page = 0;
  screens.events(reply, page, wantsMenu);
  enter(Mode::Choosing, SETTINGS_MS);
}

void showMenu() {
  screens.menu(reply, quiet, WiFi.SSID());
  enter(Mode::Menu, SETTINGS_MS);
}

void showReply() {
  if (askedForLink) return showCardLink();
  if (reply.answer == Answer::Events) {
    return wantsMenu ? showMenu() : showEvents();
  }
  if (reply.answer == Answer::Phone && reply.ask == Ask::Setup) {
    screens.phoneSetup(reply.url);
    return enter(Mode::SetupCode, CODE_MS);
  }
  if (reply.answer == Answer::NewCard || reply.answer == Answer::Phone) {
    if (reply.answer == Answer::NewCard) screens.newCard(reply.url);
    else screens.phoneCheckIn(reply.url);
    if (reply.answer == Answer::NewCard) sounds.attention();
    server.watchClaim(reply.token);
    return enter(Mode::ClaimCode, CODE_MS);
  }
  bool good = goodAnswer();
  screens.result(reply);
  if (good) sounds.ok();
  else sounds.attention();
  enter(Mode::Result, good ? RESULT_MS : PROBLEM_MS);
}

void pick(int event) {
  server.pick(reply.token, event);
  waitForAnswer("One moment...");
}

void handleMenuPress(const Point& at) {
  for (int i = 0; i < Screens::MENU_ROWS; i++) {
    if (!Screens::menuRow(i).has(at)) continue;
    screens.press(Screens::menuRow(i));
    if (i == 0) return showEvents();
    if (i == 1 && reply.current) {
      screens.askStop();
      return enter(Mode::Stopping, SETTINGS_MS);
    }
    if (i == 2) return switchWifi(true);
    if (i == 3) {
      quiet = !quiet;
      sounds.setQuiet(quiet);
      Preferences store;
      store.begin("box", false);
      store.putBool("quiet", quiet);
      store.end();
      sounds.ok();
    }
    if (i == 4) return showLinking();
    return showMenu();
  }
}

void handleChoicePress(const Point& at) {
  int pages = (reply.count + Screens::ROWS_PER_PAGE - 1) / Screens::ROWS_PER_PAGE;
  int turned = page;
  if (Screens::PREVIOUS.has(at) && page > 0) turned--;
  else if (Screens::NEXT.has(at) && page < pages - 1) turned++;
  if (turned != page) {
    page = turned;
    screens.events(reply, page, wantsMenu);
    return enter(Mode::Choosing, SETTINGS_MS);
  }
  for (int i = 0; i < Screens::ROWS_PER_PAGE; i++) {
    int index = page * Screens::ROWS_PER_PAGE + i;
    if (index < reply.count && Screens::eventRow(i).has(at)) {
      screens.press(Screens::eventRow(i));
      return pick(reply.events[index].id);
    }
  }
}

void handlePress(const Point& at) {
  bool corner = Screens::CORNER.has(at);
  if (mode == Mode::Waiting && (shown == Waiting::FindingWifi || shown == Waiting::FindingServer)) {
    if (!Screens::MOD.has(at)) return;
    screens.touchMod(at);
    petting = true;
  } else if (mode == Mode::Waiting && shown == Waiting::Ready) {
    if (corner) {
      screens.unlock();
      enter(Mode::Unlock, SETTINGS_MS);
    } else if (Screens::MOD.has(at)) {
      screens.touchMod(at);
      petting = true;
    } else if (Screens::NO_CARD.has(at)) {
      if (state.event[0] == 0) return askSetup("", false);
      askedCard = "";
      server.scan("");
      waitForAnswer("One moment...");
    }
  } else if (mode == Mode::Waiting && shown == Waiting::WifiSetup) {
    if (corner && wifi.canCancel() && shownStep != WifiLink::Step::Joined) switchWifi(false);
  } else if (mode == Mode::Result) {
    showWaiting();
  } else if (mode == Mode::Linked) {
    showLinking();
  } else if (wantsMenu && reply.answer == Answer::Events && ((mode == Mode::Choosing || mode == Mode::Stopping) ? Screens::BACK.has(at) : mode == Mode::SetupCode && corner)) {
    showMenu();
  } else if (corner && mode != Mode::Asking) {
    server.watchClaim("");
    showWaiting();
  } else if (mode == Mode::Menu) {
    handleMenuPress(at);
  } else if (mode == Mode::Stopping) {
    if (Screens::STOP.has(at)) pick(0);
    else if (Screens::KEEP.has(at)) showMenu();
  } else if (mode == Mode::Choosing) {
    handleChoicePress(at);
  }
}

#ifdef BOX_CHECK
bool checking = false;

// A build for looking at the screens from the laptop: a letter on the serial line shows a page with made-up data.
// From the first letter on, presses do nothing, so none of that data goes to the server.
void check(char what) {
  checking = true;
  if (what >= '0' && what <= '9') return screens.shootAt((what - '0') / 10.0f);
  if (what == 'p') return screens.picture();
  wantsMenu = true;
  reply = {};
  reply.answer = Answer::Events;
  reply.count = 5;
  reply.current = 2;
  for (int i = 0; i < reply.count; i++) {
    reply.events[i].id = i + 1;
    snprintf(reply.events[i].title, sizeof(reply.events[i].title), "Robotics club night %d", i + 1);
    strlcpy(reply.events[i].when, "Today, 18:00", sizeof(reply.events[i].when));
  }
  if (what == 'm') return showMenu();
  if (what == 'e') return showEvents();
  if (what == 'f') {
    page = 1;
    screens.events(reply, page, wantsMenu);
    return enter(Mode::Choosing, SETTINGS_MS);
  }
  if (what == 'r') return showWaiting();
  if (what == 'k') return showLinking();
  if (what == 'w') return switchWifi(true);
  if (what == 'x') return switchWifi(false);
  if (what == 's') {
    screens.askStop();
    return enter(Mode::Stopping, SETTINGS_MS);
  }
  if (what == 'n') {
    strlcpy(reply.url, "https://example.test/c/ABCDEFGH", sizeof(reply.url));
    screens.newCard(reply.url);
    return enter(Mode::SetupCode, CODE_MS);
  }
  if (what == 'g') {
    reply.answer = Answer::CheckedIn;
    strlcpy(reply.name, "Mali", sizeof(reply.name));
    strlcpy(reply.event, "Robotics club night", sizeof(reply.event));
    screens.result(reply);
    return enter(Mode::Result, PROBLEM_MS);
  }
}
#endif

void setup() {
  Serial.begin(115200);
  sounds.begin();
  Preferences store;
  store.begin("box", false);
  quiet = store.getBool("quiet", false);
  store.end();
  sounds.setQuiet(quiet);

  tft.init();
  tft.setRotation(3);
  tft.invertDisplay(true);
  // Picking curve 2 and then 1 again gives this screen much better contrast. Curve 1 alone looks washed out.
  tft.writecommand(ILI9341_GAMMASET);
  tft.writedata(2);
  delay(120);
  tft.writecommand(ILI9341_GAMMASET);
  tft.writedata(1);
  touchBus.begin(TOUCH_CLK, TOUCH_MISO, TOUCH_MOSI, TOUCH_CS_PIN);
  vTaskPrioritySet(nullptr, Screens::PROGRAM_PRIORITY);
  pad.begin(touchBus, Screens::TOUCH_PRIORITY);
  screens.begin();
  screens.startTask();
  showWaiting();

  std::vector<WifiLink::Network> networks;
  for (const WifiNetwork& network : WIFI_NETWORKS) networks.push_back({network.ssid, network.password});
  wifi.begin(networks);
  server.begin();

  if (reader.begin()) Serial.println("[card] reader ready");
  else readerLost();
}

void loop() {
  delay(4);  // the time in which the screen gets drawn
#ifdef BOX_CHECK
  if (Serial.available()) check(Serial.read());
#endif
  ServerState news;
  bool eventChanged = false;
  if (server.state(news)) {
    // While the server can't be reached, the last known event stays.
    if (news.online) {
      eventChanged = strcmp(news.event, state.event) != 0;
      state = news;
    } else {
      state.online = false;
    }
  }
  if (wifi.connected() && state.online) lastOnline = millis();
  bool timeUp = modeLimit > 0 && millis() - modeSince > modeLimit;

  if (mode == Mode::ReaderLost) {
    if (millis() - readerCheckedAt < READER_RETRY_MS) return;
    readerCheckedAt = millis();
    if (reader.begin()) {
      Serial.println("[card] reader ready");
      showWaiting();
    }
    return;
  }

  if (mode == Mode::Switching) {
    if (!waitingPageStays() && (wifi.setupOpen() == wifiOpening || timeUp)) showWaiting();
    return;
  }

  if (mode == Mode::Asking) {
    if (waitingPageStays()) return;
    if (server.reply(reply)) {
      showReply();
    } else if (timeUp) {
      Ask ask = reply.ask;
      reply = {};
      reply.ask = ask;
      reply.answer = Answer::Failed;
      showReply();
    }
    return;
  }

  Point at;
#ifdef BOX_CHECK
  if (checking && pad.pressed(at)) return;
#endif
  if (pad.pressed(at) && millis() - changedAt > SETTLE_MS) return handlePress(at);
  if (petting && mode == Mode::Waiting && pad.heldFor(1)) {
    if (pad.heldFor(PAT_MS)) screens.holdMod();
  } else petting = false;
  if (mode == Mode::Waiting && shown == Waiting::Ready && pad.heldFor(RECALIBRATE_HOLD_MS)) return setUpTouch();

  checkAnswerAgain();

  if (mode == Mode::Writing) {
    if (reader.scan() == linkCard) return writeLink();
    if (timeUp) {
      screens.cardMoved();
      linked(false, false);
    }
    return;
  }

  if (mode == Mode::ClaimCode) {
    char name[64];
    if (server.claimedBy(reply.token, name, sizeof(name))) {
      if (reply.ask == Ask::Setup) return askSetup(setupCard, wantsMenu);
      screens.claimed(name, reply.event, reply.answer == Answer::NewCard);
      sounds.ok();
      enter(Mode::Result, RESULT_MS);
    } else if (timeUp) {
      server.watchClaim("");
      showWaiting();
    }
  } else if ((mode == Mode::SetupCode || (mode == Mode::Choosing && !wantsMenu)) && eventChanged && state.event[0]) {
    reply = {};
    reply.answer = Answer::Picked;
    strlcpy(reply.event, state.event, sizeof(reply.event));
    showReply();
  } else if (mode == Mode::Linked) {
    if (timeUp) showLinking();
  } else if (mode != Mode::Waiting) {
    if (timeUp) showWaiting();
  } else if (whatToShow() != shown || (eventChanged && shown == Waiting::Ready) || (shown == Waiting::WifiSetup && wifi.step() != shownStep)) {
    if (shown != Waiting::Ready && whatToShow() == Waiting::Ready) sounds.readyOnce();
    showWaiting();
  } else if (shown == Waiting::WifiSetup && shownStep == WifiLink::Step::Invite && wifi.canCancel() && millis() - wifiChangeAt > WIFI_CHANGE_MS) {
    wifi.change(false);
  }

  if (millis() - readerCheckedAt > READER_CHECK_MS) {
    readerCheckedAt = millis();
    if (!reader.responds() && !reader.begin()) return readerLost();
  }
  String card = newCard();
  if (card.length()) handleCard(card);
}
