#pragma once
#include <DNSServer.h>
#include <ESPmDNS.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include <vector>

// Joins the strongest network it knows. When there's none, it opens its own network with a
// page where you pick one, so the box can move somewhere new without a computer.
class WifiLink {
 public:
  struct Network {
    String name;
    String password;
  };

  void begin(const std::vector<Network>& builtIn) {
    builtIn_ = builtIn;
    for (int i = 0; i < 6; i++) setupPassword_ += String(esp_random() % 10);
    setupPassword_ += String(10 + esp_random() % 90);
    WiFi.persistent(false);
    WiFi.setAutoReconnect(true);
    WiFi.mode(WIFI_STA);
    WiFi.setSleep(false);
    lostAt_ = millis();
  }

  // Call often. Blocks for a few seconds while it looks for a network.
  void run() {
    if (WiFi.status() == WL_CONNECTED) {
      lostAt_ = 0;
      if (changing_) {
        if (!setupOpen_) {
          listNetworks();
          openSetup();
        }
        serveSetup();
      } else if (setupOpen_) {
        closeSetup();
      }
      return;
    }
    if (lostAt_ == 0) lostAt_ = millis();
    if (setupOpen_) {
      if (serveSetup()) return;
      if (WiFi.softAPgetStationNum() > 0 || millis() - lastTry_ < 20000) return;
    }
    joinKnown();
    if (WiFi.status() != WL_CONNECTED && !setupOpen_ && millis() - lostAt_ > 15000) openSetup();
  }

  // Opens the setup page although the box is online, to move it to another network.
  void change(bool on) { changing_ = on; }

  bool connected() const { return WiFi.status() == WL_CONNECTED; }
  bool setupOpen() const { return setupOpen_; }
  const char* setupName() const { return "ModTap box"; }
  const String& setupPassword() const { return setupPassword_; }

 private:
  static const int MAX_SAVED = 5;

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

  // True after it tried the network that was just picked.
  bool serveSetup() {
    dns_.processNextRequest();
    web_.handleClient();
    if (!tryNow_ || millis() - tryNowAt_ <= 1000) return false;
    tryNow_ = false;
    changing_ = false;
    joinKnown();
    return true;
  }

  void listNetworks() {
    int found = WiFi.scanNetworks();
    found_.clear();
    for (int i = 0; i < found; i++) {
      bool listed = WiFi.SSID(i).length() == 0;
      for (const String& name : found_) listed |= name == WiFi.SSID(i);
      if (!listed) found_.push_back(WiFi.SSID(i));  // strongest first
    }
  }

  void joinKnown() {
    lastTry_ = millis();
    WiFi.disconnect();
    listNetworks();
    // The one that was just picked goes before stronger ones.
    std::vector<String> order = found_;
    for (size_t i = 0; i < order.size(); i++) {
      if (order[i] == picked_) std::swap(order[0], order[i]);
    }
    for (const String& name : order) {
      for (const Network& network : known()) {
        if (network.name != name) continue;
        Serial.printf("[wifi] joining %s\n", name.c_str());
        WiFi.begin(network.name.c_str(), network.password.c_str());
        if (WiFi.waitForConnectResult(12000) == WL_CONNECTED) {
          WiFi.scanDelete();
          Serial.printf("[wifi] connected, address %s\n", WiFi.localIP().toString().c_str());
          MDNS.end();
          MDNS.begin("modtap-box");
          failed_ = "";
          lastTry_ = millis();
          return;
        }
        failed_ = name;
        WiFi.disconnect();
      }
    }
    WiFi.scanDelete();
    lastTry_ = millis();
    Serial.println("[wifi] no known network answered");
  }

  void openSetup() {
    Serial.println("[wifi] opening setup");
    WiFi.mode(WIFI_AP_STA);
    WiFi.softAP(setupName(), setupPassword_.c_str());
    dns_.start(53, "*", WiFi.softAPIP());
    web_.on("/save", HTTP_POST, [this]() {
      Network added = {web_.arg("name"), web_.arg("password")};
      if (added.name.length() == 0 || added.name.length() > 32 || added.password.length() > 63) {
        web_.send(400, "text/html", page("<p>Pick a network first.</p><a href='/'>Back</a>"));
        return;
      }
      save(added);
      picked_ = added.name;
      failed_ = "";
      web_.send(200, "text/html", page("<p>Saved. The box is joining <b>" + escape(added.name) +
                                       "</b> now.</p><p>If its screen shows this setup again, the password was wrong.</p>"));
      tryNow_ = true;
      tryNowAt_ = millis();
    });
    // Phones open the page by themselves when every address leads to it.
    web_.onNotFound([this]() {
      String options;
      for (const String& name : found_) options += "<option>" + escape(name) + "</option>";
      String problem = failed_.length() ? "<p class=bad>Couldn't join " + escape(failed_) + ". Check the password.</p>" : "";
      web_.send(200, "text/html", page(problem +
        "<form method=post action=/save><label>Wi-Fi network<select name=name>" + options +
        "</select></label><label>Password<input name=password type=password maxlength=63 autocomplete=off></label>"
        "<button>Connect the box</button></form><p>Only 2.4 GHz networks show up here.</p>"));
    });
    web_.begin();
    setupOpen_ = true;
  }

  void closeSetup() {
    web_.stop();
    dns_.stop();
    WiFi.softAPdisconnect(true);
    WiFi.mode(WIFI_STA);
    setupOpen_ = false;
  }

  static String escape(const String& text) {
    String safe;
    for (char c : text) {
      if (c == '&') safe += "&amp;";
      else if (c == '<') safe += "&lt;";
      else if (c == '>') safe += "&gt;";
      else if (c == '"') safe += "&quot;";
      else safe += c;
    }
    return safe;
  }

  static String page(const String& body) {
    return "<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'>"
           "<title>ModTap box</title><style>body{font:18px system-ui,sans-serif;max-width:26rem;margin:2rem auto;padding:0 1.25rem;color:#1f2d3d}"
           "label{display:block;font-weight:700;margin:1.25rem 0}select,input{display:block;width:100%;box-sizing:border-box;height:3.25rem;margin-top:.5rem;"
           "padding:0 1rem;font:inherit;border:2px solid #000;border-radius:14px;background:#f4f7f8}button{width:100%;height:3.5rem;border:0;border-radius:14px;"
           "font:inherit;font-weight:700;color:#fff;background:linear-gradient(90deg,#0b8a78,#1b6a9a)}.bad{color:#b91c1c;font-weight:700}</style>"
           "<h1>Connect the box</h1>" + body + "</html>";
  }

  std::vector<Network> builtIn_;
  std::vector<String> found_;
  String setupPassword_, failed_, picked_;
  volatile bool setupOpen_ = false, changing_ = false;
  bool tryNow_ = false;
  uint32_t lostAt_ = 0, lastTry_ = 0, tryNowAt_ = 0;
  DNSServer dns_;
  WebServer web_{80};
};
