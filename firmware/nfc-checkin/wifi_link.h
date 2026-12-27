#pragma once
#include <ArduinoJson.h>
#include <DNSServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include <vector>
#include "wifi_page.h"

// Joins a network it knows, the one picked last before all others. When there's none, it opens its
// own network with a page where you pick one, so the box can move somewhere new without a computer.
class WifiLink {
 public:
  struct Network {
    String name;
    String password;
  };
  // Where the setup is: waiting for a phone, waiting for a pick, trying it, and how that went.
  enum class Step : uint8_t { Invite, Choose, Joining, Joined, Failed };

  void begin(const std::vector<Network>& builtIn) {
    builtIn_ = builtIn;
    WiFi.persistent(false);
    WiFi.setAutoReconnect(true);
    WiFi.mode(WIFI_STA);
    WiFi.setSleep(false);
    WiFi.onEvent([this](arduino_event_id_t, arduino_event_info_t info) {
      uint8_t reason = info.wifi_sta_disconnected.reason;
      if (reason == WIFI_REASON_ASSOC_LEAVE) return;
      Serial.printf("[wifi] turned away, reason %d\n", reason);
      // One failed try gives several reasons, so the ones that say something are counted.
      if (reason == WIFI_REASON_4WAY_HANDSHAKE_TIMEOUT || reason == WIFI_REASON_HANDSHAKE_TIMEOUT || reason == WIFI_REASON_AUTH_FAIL) badPassword_ = badPassword_ + 1;
      if (reason == WIFI_REASON_NO_AP_FOUND) missing_ = missing_ + 1;
    }, ARDUINO_EVENT_WIFI_STA_DISCONNECTED);
    nameSetup();
    addPages();
    lostAt_ = millis();
  }

  // Call often. Blocks for a few seconds while it looks for a network it knows.
  void run() {
    if (setupOpen_) return runSetup();
    if (changing_) return openSetup(true);
    if (connected()) {
      lostAt_ = 0;
      return;
    }
    if (lostAt_ == 0) lostAt_ = millis();
    joinKnown();
    if (!connected() && millis() - lostAt_ > 15000) openSetup(false);
  }

  // Opens the setup although the box has Wi-Fi, to move it to another network. False goes back to the one it had.
  void change(bool on) { changing_ = on; }

  bool connected() const { return WiFi.status() == WL_CONNECTED; }
  bool setupOpen() const { return setupOpen_; }
  bool canCancel() const { return byChoice_; }
  Step step() const { return step_; }
  const char* target() const { return target_; }
  const char* trouble() const { return trouble_; }
  const char* setupName() const { return setupName_; }
  const char* setupPassword() const { return setupPassword_; }

 private:
  static const int MAX_SAVED = 5;
  static const uint32_t JOIN_MS = 20000, JOINED_MS = 7000, FAILED_MS = 6000, RETRY_KNOWN_MS = 30000, PHONE_GONE_MS = 8000;
  struct Found {
    String name;
    int bars, lock;  // lock: 0 open, 1 a password, 2 also a user name
  };

  std::vector<Network> known() {
    std::vector<Network> all;
    Preferences store;
    store.begin("wifi", true);
    for (int i = 0; i < MAX_SAVED; i++) {
      String name = store.getString(("n" + String(i)).c_str(), "");
      if (name.length()) all.push_back({name, store.getString(("p" + String(i)).c_str(), "")});
    }
    store.end();
    all.insert(all.end(), builtIn_.begin(), builtIn_.end());
    return all;
  }

  void save(const Network& added) {
    std::vector<Network> keep = {added};
    for (const Network& network : known()) {
      bool isBuiltIn = false;
      for (const Network& other : builtIn_) isBuiltIn |= other.name == network.name && other.password == network.password;
      if (!isBuiltIn && network.name != added.name && keep.size() < MAX_SAVED) keep.push_back(network);
    }
    Preferences store;
    store.begin("wifi", false);
    store.clear();
    for (size_t i = 0; i < keep.size(); i++) {
      store.putString(("n" + String(i)).c_str(), keep[i].name);
      store.putString(("p" + String(i)).c_str(), keep[i].password);
    }
    store.end();
  }

  // Each box has a name and a password of its own that stay the same, because phones remember them.
  void nameSetup() {
    snprintf(setupName_, sizeof(setupName_), "ModTap %04X", (unsigned)(ESP.getEfuseMac() >> 32) & 0xFFFF);
    Preferences store;
    store.begin("box", false);
    String password = store.getString("setup", "");
    if (password.length() != 8) {
      password = String(10000000 + esp_random() % 90000000);
      store.putString("setup", password);
    }
    store.end();
    strlcpy(setupPassword_, password.c_str(), sizeof(setupPassword_));
  }

  // Tries in the background would keep the box's own network from answering the phone.
  void stopTrying() {
    WiFi.setAutoReconnect(false);
    WiFi.disconnect();
  }

  void joinKnown() {
    lastTry_ = millis();
    WiFi.setAutoReconnect(true);
    WiFi.disconnect();
    int count = WiFi.scanNetworks();
    std::vector<String> near;
    for (int i = 0; i < count; i++) near.push_back(WiFi.SSID(i));
    WiFi.scanDelete();
    for (const Network& network : known()) {
      if (std::find(near.begin(), near.end(), network.name) == near.end()) continue;
      Serial.printf("[wifi] joining %s\n", network.name.c_str());
      WiFi.begin(network.name.c_str(), network.password.c_str());
      if (WiFi.waitForConnectResult(15000) == WL_CONNECTED) return joined();
      WiFi.disconnect();
    }
    if (setupOpen_) stopTrying();
    lastTry_ = millis();
    Serial.println("[wifi] no known network answered");
  }

  void joined() {
    Serial.printf("[wifi] connected, address %s\n", WiFi.localIP().toString().c_str());
    MDNS.end();
    MDNS.begin("modtap-box");
  }

  void openSetup(bool byChoice) {
    Serial.println("[wifi] opening setup");
    byChoice_ = byChoice;
    if (!connected()) stopTrying();
    WiFi.mode(WIFI_AP_STA);
    WiFi.softAP(setupName_, setupPassword_);
    dns_.start(53, "*", WiFi.softAPIP());
    web_.begin();
    lastTry_ = phoneAt_ = millis();
    wantsJoin_ = scanning_ = false;
    trouble_ = "";
    step_ = Step::Invite;
    setupOpen_ = true;
    startScan();
  }

  void closeSetup() {
    Serial.println("[wifi] closing setup");
    web_.stop();
    dns_.stop();
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    changing_ = byChoice_ = setupOpen_ = false;
    lostAt_ = 0;
  }

  void runSetup() {
    dns_.processNextRequest();
    web_.handleClient();
    collectScan();
    uint32_t spent = millis() - stepAt_;
    if (step_ == Step::Joined) {
      if (spent > JOINED_MS) closeSetup();  // until then the phone can read how it went
      return;
    }
    // Back to the network it had before.
    if (byChoice_ && !changing_) return closeSetup();
    if (step_ == Step::Joining) return checkJoin(spent);
    if (wantsJoin_) return startJoin();
    if (step_ == Step::Failed && spent < FAILED_MS) return;

    if (WiFi.softAPgetStationNum() > 0) phoneAt_ = millis();
    bool phone = millis() - phoneAt_ < PHONE_GONE_MS && WiFi.softAPgetStationNum() + (step_ != Step::Invite) > 0;
    Step next = phone ? Step::Choose : Step::Invite;
    if (next != step_) go(next);
    if (!byChoice_ && !phone && millis() - lastTry_ > RETRY_KNOWN_MS) {
      joinKnown();
      if (connected()) closeSetup();
    }
  }

  void go(Step next) {
    stepAt_ = millis();
    step_ = next;
  }

  // Only the network that was picked, so another one can never pass for it.
  void startJoin() {
    if (scanning_ && millis() - scanAt_ < 6000) return;
    wantsJoin_ = false;
    trouble_ = "";
    strlcpy(target_, picked_.name.c_str(), sizeof(target_));
    Serial.printf("[wifi] trying %s\n", target_);
    WiFi.disconnect();
    for (int i = 0; i < 50 && connected(); i++) delay(10);
    badPassword_ = missing_ = 0;
    WiFi.setAutoReconnect(true);
    WiFi.begin(picked_.name.c_str(), picked_.password.length() ? picked_.password.c_str() : nullptr);
    go(Step::Joining);
  }

  void checkJoin(uint32_t spent) {
    if (connected() && WiFi.SSID() == picked_.name) {
      save(picked_);
      joined();
      return go(Step::Joined);
    }
    if (badPassword_ < 2 && missing_ < 3 && spent < JOIN_MS) return;
    stopTrying();
    trouble_ = badPassword_ ? "The password isn't right."
               : missing_   ? "The box can't find it. Is it too far away, or 5 GHz?"
                            : "It didn't answer. Try again, or move the box closer.";
    Serial.printf("[wifi] %s: %s\n", target_, trouble_);
    go(Step::Failed);
  }

  void startScan() {
    if (scanning_ || step_ == Step::Joining) return;
    scanning_ = WiFi.scanNetworks(true, false, false, 150) == WIFI_SCAN_RUNNING;
    scanAt_ = millis();
  }

  void collectScan() {
    if (!scanning_) return;
    int count = WiFi.scanComplete();
    if (count == WIFI_SCAN_RUNNING) return;
    scanning_ = false;
    if (count < 0) return;
    found_.clear();
    for (int i = 0; i < count; i++) {  // strongest first
      String name = WiFi.SSID(i);
      bool listed = name.length() == 0 || name == setupName_;
      for (const Found& other : found_) listed |= other.name == name;
      if (listed) continue;
      int power = WiFi.RSSI(i), type = WiFi.encryptionType(i);
      bool person = type == WIFI_AUTH_WPA2_ENTERPRISE || type == WIFI_AUTH_WPA3_ENTERPRISE || type == WIFI_AUTH_WPA2_WPA3_ENTERPRISE;
      found_.push_back({name, power > -55 ? 4 : power > -67 ? 3 : power > -78 ? 2 : 1, person ? 2 : type == WIFI_AUTH_OPEN ? 0 : 1});
    }
    WiFi.scanDelete();
  }

  void addPages() {
    web_.on("/state", HTTP_GET, [this]() {
      JsonDocument state;
      state["step"] = wantsJoin_ || step_ == Step::Joining ? "joining" : step_ == Step::Joined ? "joined" : "choose";
      state["now"] = connected() ? WiFi.SSID() : String();
      state["to"] = wantsJoin_ ? picked_.name.c_str() : target_;
      state["why"] = trouble_;
      state["busy"] = scanning_;
      JsonArray nets = state["nets"].to<JsonArray>();
      for (const Found& found : found_) {
        JsonObject net = nets.add<JsonObject>();
        net["n"] = found.name;
        net["b"] = found.bars;
        net["k"] = found.lock;
      }
      answer(state);
    });
    web_.on("/scan", HTTP_POST, [this]() {
      startScan();
      answer(JsonDocument());
    });
    web_.on("/join", HTTP_POST, [this]() {
      JsonDocument reply;
      Network picked = {web_.arg("name"), web_.arg("password")};
      if (picked.name.length() == 0 || picked.name.length() > 32) reply["problem"] = "Fill in the name of the Wi-Fi.";
      else if (picked.password.length() > 63 || (picked.password.length() > 0 && picked.password.length() < 8)) reply["problem"] = "Wi-Fi passwords have at least 8 characters.";
      else if (step_ != Step::Joining && step_ != Step::Joined) {
        picked_ = picked;
        wantsJoin_ = true;
      }
      answer(reply);
    });
    // Phones open the page by themselves when every address leads to it.
    web_.onNotFound([this]() {
      web_.sendHeader("Cache-Control", "no-store");
      web_.send_P(200, "text/html", WIFI_PAGE);
    });
  }

  void answer(const JsonDocument& reply) {
    String text;
    serializeJson(reply, text);
    web_.sendHeader("Cache-Control", "no-store");
    web_.send(200, "application/json", text == "null" ? "{}" : text);
  }

  std::vector<Network> builtIn_;
  std::vector<Found> found_;
  Network picked_;
  char setupName_[16] = "", setupPassword_[9] = "", target_[33] = "";
  const char* volatile trouble_ = "";
  volatile Step step_ = Step::Invite;
  volatile bool setupOpen_ = false, changing_ = false, byChoice_ = false;
  volatile uint8_t badPassword_ = 0, missing_ = 0;
  bool wantsJoin_ = false, scanning_ = false;
  uint32_t lostAt_ = 0, lastTry_ = 0, stepAt_ = 0, scanAt_ = 0, phoneAt_ = 0;
  DNSServer dns_;
  WebServer web_{80};
};
