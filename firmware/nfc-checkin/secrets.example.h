#pragma once

struct WifiNetwork {
  const char* ssid;
  const char* password;
};

// Copy this file to secrets.h and fill it in. 2.4 GHz only: the ESP32 can't see 5 GHz networks.
const WifiNetwork WIFI_NETWORKS[] = {
  {"network name", "password"},
};

// Tried in order. The first one that answers is used.
const char* const SERVER_ADDRESSES[] = {"https://modtap.oakar.dev", "http://your-laptop.local:3000"};

// The same value as DEVICE_KEY on the server.
const char* const DEVICE_KEY = "";
