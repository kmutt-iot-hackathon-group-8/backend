#pragma once
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <NetworkClientSecure.h>
#include "wifi_link.h"

enum class Ask : uint8_t { Scan, Setup, Pick, CardLink };
enum class Answer : uint8_t { CheckedIn, AlreadyCheckedIn, NewCard, Phone, NoEvent, Events, NotYours, InUse, Picked, Link, Linked, Failed };

struct EventRow {
  int id;
  char title[100];
  char when[40];
};

struct Reply {
  static const int MAX_EVENTS = 30;
  Ask ask;
  Answer answer;
  char name[64];
  char event[128];
  char when[40];
  char problem[128];
  char url[192];
  char token[33];
  int current;
  int count;
  uint32_t question;
  EventRow events[MAX_EVENTS];
};

struct ServerState {
  bool online;
  bool blocked;
  char name[64];
  char event[128];
};

// Talks to the server from its own task, so the screen and the card reader never wait for the network.
class ServerLink {
 public:
  ServerLink(WifiLink& wifi, const char* const* addresses, size_t count, const char* factoryKey)
      : wifi_(wifi), addresses_(addresses), count_(count), factoryKey_(factoryKey) {}

  void begin() {
    questions_ = xQueueCreate(1, sizeof(Question));
    replies_ = xQueueCreate(1, sizeof(Reply));
    states_ = xQueueCreate(1, sizeof(ServerState));
    claims_ = xQueueCreate(1, sizeof(ClaimToken));
    claimed_ = xQueueCreate(1, sizeof(ClaimedBy));
    xTaskCreatePinnedToCore([](void* self) { static_cast<ServerLink*>(self)->task(); }, "server", 12288, this, 1, nullptr, 0);
  }

  // An empty card means the person has none with them, and gets a code for their phone.
  void scan(const String& card) { ask(Ask::Scan, card.c_str()); }
  void setup(const String& card) { ask(Ask::Setup, card.c_str()); }
  // Asks for the link to write on a card that's handed out.
  void cardLink(const String& card) { ask(Ask::CardLink, card.c_str()); }
  // Event 0 frees the box.
  void pick(const char* token, int event) { ask(Ask::Pick, token, event); }
  // Only the answer to the newest question counts.
  bool reply(Reply& out) { return xQueueReceive(replies_, &out, 0) && out.question == newest_; }
  bool state(ServerState& out) { return xQueueReceive(states_, &out, 0); }

  // Asks for the box's event more often, while someone is choosing it on their phone.
  void hurry(bool on) { hurry_ = on; }

  // Watches a new card's code until someone uses it. An empty token stops watching.
  void watchClaim(const char* token) {
    ClaimToken watch = {};
    strlcpy(watch.text, token, sizeof(watch.text));
    xQueueReset(claimed_);
    xQueueOverwrite(claims_, &watch);
  }
  bool claimedBy(const char* token, char* name, size_t size) {
    ClaimedBy by;
    if (!xQueueReceive(claimed_, &by, 0) || strcmp(by.token, token) != 0) return false;
    strlcpy(name, by.name, size);
    return true;
  }

 private:
  struct Question { Ask ask; char text[36]; int event; uint32_t number; };
  struct ClaimToken { char text[33]; };
  struct ClaimedBy { char token[33]; char name[64]; };
  static const uint32_t STATE_EVERY_MS = 5000, CLAIM_EVERY_MS = 1500, HURRY_EVERY_MS = 1500, RETRY_EVERY_MS = 2000;

  void ask(Ask what, const char* text, int event = 0) {
    Question question = {what, "", event, ++newest_};
    strlcpy(question.text, text, sizeof(question.text));
    xQueueReset(replies_);
    xQueueOverwrite(questions_, &question);
  }

  void task() {
    uint32_t lastState = 0, lastClaim = 0;
    secure_.useBuiltinCACertBundle();
    secure_.setHandshakeTimeout(10);
    http_.setReuse(true);
    http_.setConnectTimeout(4000);
    http_.setTimeout(6000);
    for (;;) {
      wifi_.run();
      // The setup page needs quick answers, so the server waits. It may be found elsewhere on the new network.
      if (wifi_.setupOpen()) {
        if (!wifi_.connected()) {
          report({});
          address_ = "";
        }
        vTaskDelay(pdMS_TO_TICKS(5));
        continue;
      }
      if (!wifi_.connected()) {
        report({});
        Question dropped;
        if (xQueueReceive(questions_, &dropped, 0)) fail(dropped);
        vTaskDelay(pdMS_TO_TICKS(20));
        continue;
      }
      xQueueReceive(claims_, &watching_, 0);
      Question question;
      if (xQueueReceive(questions_, &question, pdMS_TO_TICKS(30))) {
        send(question);
        lastState = millis();
      } else if (watching_.text[0] && millis() - lastClaim > CLAIM_EVERY_MS) {
        checkClaim();
        lastClaim = millis();
      } else if (lastState == 0 || millis() - lastState > (!state_.online ? RETRY_EVERY_MS : hurry_ ? HURRY_EVERY_MS : STATE_EVERY_MS)) {
        askState();
        lastState = millis();
      }
    }
  }

  // Returns the HTTP status, or a negative number when the server couldn't be reached.
  int call(const char* path, const char* body, JsonDocument& answer) {
    if (address_.length() == 0 && !findServer()) return -1;
    int status = -1;
    // The second try covers a kept-open connection that the server had closed.
    for (int attempt = 0; attempt < 2 && status < 0; attempt++) status = request(address_, path, body, answer);
    if (status < 0 && ++failures_ >= 2) address_ = "";
    if (status >= 0) failures_ = 0;
    if (status == 401) forgetKey();
    return status;
  }

  int request(const String& address, const char* path, const char* body, JsonDocument& answer) {
    String url = address + "/api/device" + path;
    bool started = url.startsWith("https://") ? http_.begin(secure_, url) : http_.begin(plain_, url);
    if (!started) return -1;
    if (key_.length()) http_.addHeader("X-Box-Key", key_);
    else http_.addHeader("X-Factory-Key", factoryKey_);
    if (body) http_.addHeader("Content-Type", "application/json");
    int status = body ? http_.POST(String(body)) : http_.GET();
    if (status > 0 && deserializeJson(answer, http_.getString())) answer.clear();
    http_.end();
    if (status != 200) Serial.printf("[server] %s%s answered %d\n", address.c_str(), path, status);
    return status;
  }

  // Uses the first address on the list that answers. Looking up a .local name can take many tries,
  // so the numbers it had last time go first.
  bool findServer() {
    for (size_t i = 0; i < count_; i++) {
      loadKey(addresses_[i]);
      bool local = strstr(addresses_[i], ".local");
      String last = local ? lastAddress() : "";
      if (last.length() && key_.length() && tryServer(last)) return true;
      loadKey(addresses_[i]);
      String address = resolveLocal(addresses_[i]);
      if (address.length() == 0 || !tryServer(address)) continue;
      if (local) rememberAddress(address);
      return true;
    }
    return false;
  }

  bool tryServer(const String& address) {
    if (key_.length() == 0 && !registerBox(address)) return false;
    JsonDocument answer;
    int status = request(address, "/state", nullptr, answer);
    if (status == 401) forgetKey();
    if (status != 200 && status != 403) return false;
    address_ = address;
    Serial.printf("[server] using %s\n", address.c_str());
    return true;
  }

  String lastAddress() const {
    Preferences store;
    store.begin("box", true);
    String address = store.getString(("a" + keyName_).c_str(), "");
    store.end();
    return address;
  }

  void rememberAddress(const String& address) {
    Preferences store;
    store.begin("box", false);
    store.putString(("a" + keyName_).c_str(), address);
    store.end();
  }

  // Every server knows this box by a key of its own, kept across restarts.
  void loadKey(const char* server) {
    uint32_t hash = 2166136261;
    for (const char* c = server; *c; c++) hash = (hash ^ *c) * 16777619;
    keyName_ = "k" + String(hash, HEX);
    Preferences store;
    store.begin("box", true);
    key_ = store.getString(keyName_.c_str(), "");
    store.end();
  }

  bool registerBox(const String& address) {
    JsonDocument answer;
    if (request(address, "/register", "{}", answer) != 201) return false;
    key_ = answer["key"] | "";
    if (key_.length() == 0) return false;
    Preferences store;
    store.begin("box", false);
    store.putString(keyName_.c_str(), key_);
    store.end();
    Serial.println("[server] registered");
    return true;
  }

  // The server doesn't know this key any more, so the box registers again.
  void forgetKey() {
    Preferences store;
    store.begin("box", false);
    store.remove(keyName_.c_str());
    store.end();
    key_ = "";
    address_ = "";
  }

  // The normal lookup doesn't know names ending in .local.
  static String resolveLocal(String address) {
    int start = address.indexOf("://") + 3;
    int end = address.indexOf(".local");
    if (end == -1) return address;
    IPAddress ip = MDNS.queryHost(address.substring(start, end), 1500);
    if (ip == IPAddress()) return "";
    return address.substring(0, start) + ip.toString() + address.substring(end + 6);
  }

  void askState() {
    JsonDocument answer;
    int status = call("/state", nullptr, answer);
    report(readState(status, answer));
  }

  static ServerState readState(int status, JsonDocument& answer) {
    ServerState state = {};
    state.online = status == 200 || status == 403;
    state.blocked = status == 403;
    strlcpy(state.name, answer["name"] | "", sizeof(state.name));
    strlcpy(state.event, answer["event"]["title"] | "", sizeof(state.event));
    return state;
  }

  void report(const ServerState& state) {
    bool same = state.online == state_.online && state.blocked == state_.blocked && !strcmp(state.name, state_.name) && !strcmp(state.event, state_.event);
    if (known_ && same) return;
    known_ = true;
    state_ = state;
    xQueueOverwrite(states_, &state);
  }

  void fail(const Question& question) {
    reply_ = {};
    reply_.ask = question.ask;
    reply_.question = question.number;
    reply_.answer = Answer::Failed;
    xQueueOverwrite(replies_, &reply_);
  }

  void send(const Question& question) {
    JsonDocument body, answer;
    String path = question.ask == Ask::Scan ? "/scans" : question.ask == Ask::CardLink ? "/card-links" : "/setups";
    if (question.ask == Ask::Pick) {
      path += String("/") + question.text;
      if (question.event) body["eventId"] = question.event;
      else body["eventId"] = nullptr;
    } else if (question.text[0]) {
      body["cardId"] = question.text;
    }
    String text;
    serializeJson(body, text);
    if (text == "null") text = "{}";
    uint32_t start = millis();
    int status = call(path.c_str(), text.c_str(), answer);
    Serial.printf("[server] %s answered %d in %lu ms\n", question.ask == Ask::Scan ? "scan" : question.ask == Ask::Setup ? "setup" : question.ask == Ask::Pick ? "pick" : "card link", status, millis() - start);

    reply_ = {};
    reply_.ask = question.ask;
    reply_.question = question.number;
    reply_.answer = question.ask == Ask::Pick && status == 200 ? Answer::Picked : readAnswer(status, answer["result"] | "");
    strlcpy(reply_.name, answer["name"] | "", sizeof(reply_.name));
    strlcpy(reply_.event, answer["event"]["title"] | "", sizeof(reply_.event));
    strlcpy(reply_.url, answer["url"] | "", sizeof(reply_.url));
    strlcpy(reply_.token, answer["token"] | "", sizeof(reply_.token));
    if (status > 0) strlcpy(reply_.problem, answer["message"] | "", sizeof(reply_.problem));
    if (reply_.answer == Answer::InUse) moment(answer["event"]["endDate"] | "", answer["event"]["endTime"] | "").toCharArray(reply_.when, sizeof(reply_.when));
    reply_.current = answer["current"] | 0;
    for (JsonObject event : answer["events"].as<JsonArray>()) {
      if (reply_.count == Reply::MAX_EVENTS) break;
      EventRow& row = reply_.events[reply_.count++];
      row.id = event["id"];
      strlcpy(row.title, event["title"] | "", sizeof(row.title));
      bool on = !strcmp(event["status"] | "", "ongoing");
      String when = on ? "On now, until " + moment(event["endDate"] | "", event["endTime"] | "") : moment(event["startDate"] | "", event["startTime"] | "");
      when.toCharArray(row.when, sizeof(row.when));
    }
    if (reply_.answer == Answer::Picked) report(readState(status, answer));
    xQueueOverwrite(replies_, &reply_);
  }

  static Answer readAnswer(int status, const String& result) {
    if (status != 200) return Answer::Failed;
    if (result == "checked_in") return Answer::CheckedIn;
    if (result == "already_checked_in") return Answer::AlreadyCheckedIn;
    if (result == "new_card") return Answer::NewCard;
    if (result == "phone") return Answer::Phone;
    if (result == "no_event") return Answer::NoEvent;
    if (result == "events") return Answer::Events;
    if (result == "not_yours") return Answer::NotYours;
    if (result == "in_use") return Answer::InUse;
    if (result == "link") return Answer::Link;
    if (result == "linked") return Answer::Linked;
    return Answer::Failed;
  }

  // "2026-02-03" and "18:00" become "Feb 3, 6:00 PM".
  static String moment(const String& date, const String& time) {
    static const char* const MONTHS[] = {"Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"};
    int month = date.substring(5, 7).toInt(), hour = time.substring(0, 2).toInt();
    if (month < 1 || month > 12) return "";
    return String(MONTHS[month - 1]) + " " + date.substring(8, 10).toInt() + ", " + (hour % 12 ? hour % 12 : 12) + time.substring(2, 5) + (hour < 12 ? " AM" : " PM");
  }

  void checkClaim() {
    JsonDocument answer;
    String path = String("/claims/") + watching_.text;
    if (call(path.c_str(), nullptr, answer) != 200 || !(answer["done"] | false)) return;
    ClaimedBy by = {};
    strlcpy(by.token, watching_.text, sizeof(by.token));
    strlcpy(by.name, answer["name"] | "", sizeof(by.name));
    xQueueOverwrite(claimed_, &by);
  }

  WifiLink& wifi_;
  const char* const* addresses_;
  size_t count_;
  const char* factoryKey_;
  String address_, key_, keyName_;
  int failures_ = 0;
  uint32_t newest_ = 0;
  bool known_ = false;
  volatile bool hurry_ = false;
  ServerState state_ = {};
  Reply reply_ = {};
  ClaimToken watching_ = {};
  NetworkClient plain_;
  NetworkClientSecure secure_;
  HTTPClient http_;
  QueueHandle_t questions_, replies_, states_, claims_, claimed_;
};
