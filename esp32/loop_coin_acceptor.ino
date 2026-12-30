#include <Arduino.h>
#include <ArduinoJson.h>
#include <BLE2902.h>
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>
#include <cstring>

// The JuanKiosk board in the provided photo is labeled CoinSlot = P15 and
// Trigger = High. Use its conditioned coin-slot signal, not GPIO 27.
constexpr uint8_t COIN_INPUT_PIN = 15;
constexpr int COIN_PULSE_EDGE = RISING;
constexpr bool USE_COIN_INHIBIT = false;
constexpr uint8_t COIN_INHIBIT_PIN = 26;
constexpr bool COIN_INHIBIT_ACTIVE_HIGH = true;
constexpr uint32_t PULSE_DEBOUNCE_US = 2000;
constexpr uint32_t PULSE_TRAIN_GAP_US = 300000;
constexpr uint8_t CHARGER_PIN = 32;
constexpr bool CHARGER_ACTIVE_HIGH = true;
constexpr uint32_t BATTERY_REPORT_TIMEOUT_MS = 90000;
constexpr uint8_t DEFAULT_CHARGE_START_PERCENT = 20;
constexpr uint8_t DEFAULT_CHARGE_STOP_PERCENT = 90;

constexpr char BLE_DEVICE_NAME[] = "LoopCoinESP32";
constexpr char SERVICE_UUID[] = "a8b62f00-4c57-4f4d-9c8e-5d8ac2010000";
constexpr char COIN_EVENT_UUID[] = "a8b62f01-4c57-4f4d-9c8e-5d8ac2010000";
constexpr char CONTROL_UUID[] = "a8b62f02-4c57-4f4d-9c8e-5d8ac2010000";
constexpr char STATUS_UUID[] = "a8b62f03-4c57-4f4d-9c8e-5d8ac2010000";

struct CoinPulseMapping {
  uint16_t pulses;
  uint16_t valuePhp;
};

// Configure the coin acceptor to match these pulse counts, or edit this table.
// Example only: 1 pulse = ₱1, 5 pulses = ₱5, etc.
constexpr CoinPulseMapping COIN_MAPPINGS[] = {
    {1, 1},
    {5, 5},
    {10, 10},
    {20, 20},
};
constexpr size_t COIN_MAPPING_COUNT =
    sizeof(COIN_MAPPINGS) / sizeof(COIN_MAPPINGS[0]);

portMUX_TYPE pulseMux = portMUX_INITIALIZER_UNLOCKED;
volatile uint16_t pendingPulseCount = 0;
volatile uint32_t lastPulseMicros = 0;
volatile bool acceptorArmed = false;
volatile bool statusNeedsUpdate = false;
portMUX_TYPE chargeMux = portMUX_INITIALIZER_UNLOCKED;
uint8_t batteryPercent = 0;
uint8_t chargeStartPercent = DEFAULT_CHARGE_START_PERCENT;
uint8_t chargeStopPercent = DEFAULT_CHARGE_STOP_PERCENT;
uint32_t lastBatteryReportAt = 0;
bool hasBatteryReport = false;
bool chargerOn = false;

BLECharacteristic* coinEventCharacteristic = nullptr;
BLECharacteristic* statusCharacteristic = nullptr;
bool centralConnected = false;
uint32_t eventSequence = 0;

void writeChargerState(bool enabled) {
  digitalWrite(CHARGER_PIN, enabled == CHARGER_ACTIVE_HIGH ? HIGH : LOW);
}

void updateCharger() {
  const uint32_t now = millis();
  portENTER_CRITICAL(&chargeMux);
  if (hasBatteryReport &&
      static_cast<uint32_t>(now - lastBatteryReportAt) >
          BATTERY_REPORT_TIMEOUT_MS) {
    hasBatteryReport = false;
  }

  if (!hasBatteryReport) {
    chargerOn = false;
  } else if (chargerOn && batteryPercent >= chargeStopPercent) {
    chargerOn = false;
  } else if (!chargerOn && batteryPercent <= chargeStartPercent) {
    chargerOn = true;
  }

  writeChargerState(chargerOn);
  portEXIT_CRITICAL(&chargeMux);
}

bool reportBattery(int percent, int startPercent, int stopPercent) {
  if (percent < 0 || percent > 100 ||
      startPercent < 0 || startPercent > 99 ||
      stopPercent < 1 || stopPercent > 100 ||
      startPercent >= stopPercent) {
    return false;
  }

  portENTER_CRITICAL(&chargeMux);
  batteryPercent = static_cast<uint8_t>(percent);
  chargeStartPercent = static_cast<uint8_t>(startPercent);
  chargeStopPercent = static_cast<uint8_t>(stopPercent);
  lastBatteryReportAt = millis();
  hasBatteryReport = true;
  portEXIT_CRITICAL(&chargeMux);
  updateCharger();
  Serial.printf("Battery report: %d%%; charger %s (start <= %d%%, stop >= %d%%)\n",
                percent, chargerOn ? "ON" : "OFF", startPercent, stopPercent);
  return true;
}

bool parseCompactBatteryCommand(const String& command) {
  int percent = -1;
  int startPercent = -1;
  int stopPercent = -1;
  int parsedLength = 0;
  if (sscanf(command.c_str(), "B,%d,%d,%d%n",
             &percent, &startPercent, &stopPercent, &parsedLength) != 3 ||
      parsedLength != command.length()) {
    return false;
  }
  return reportBattery(percent, startPercent, stopPercent);
}

void IRAM_ATTR onCoinPulse() {
  const uint32_t now = micros();

  portENTER_CRITICAL_ISR(&pulseMux);
  if (lastPulseMicros == 0 ||
      static_cast<uint32_t>(now - lastPulseMicros) >= PULSE_DEBOUNCE_US) {
    if (pendingPulseCount < UINT16_MAX) {
      ++pendingPulseCount;
    }
    lastPulseMicros = now;
  }
  portEXIT_CRITICAL_ISR(&pulseMux);
}

void setAcceptorArmed(bool armed) {
  portENTER_CRITICAL(&pulseMux);
  acceptorArmed = armed;
  pendingPulseCount = 0;
  lastPulseMicros = 0;
  portEXIT_CRITICAL(&pulseMux);
  if (USE_COIN_INHIBIT) {
    const bool inhibitOutputHigh = armed
        ? !COIN_INHIBIT_ACTIVE_HIGH
        : COIN_INHIBIT_ACTIVE_HIGH;
    digitalWrite(COIN_INHIBIT_PIN, inhibitOutputHigh ? HIGH : LOW);
  }
  statusNeedsUpdate = true;
}

uint16_t valueForPulseCount(uint16_t pulses) {
  for (size_t i = 0; i < COIN_MAPPING_COUNT; ++i) {
    if (COIN_MAPPINGS[i].pulses == pulses) {
      return COIN_MAPPINGS[i].valuePhp;
    }
  }
  return 0;
}

void publishStatus() {
  const bool armed = acceptorArmed;
  const char* status = armed ? "ARMED" : "DISARMED";
  statusCharacteristic->setValue(status);
  if (centralConnected) {
    statusCharacteristic->notify();
  }
  Serial.printf("Acceptor %s\n", status);
}

void publishCoinEvent(uint16_t pulses) {
  const uint16_t valuePhp = valueForPulseCount(pulses);
  const bool accepted = valuePhp > 0;
  char payload[24];

  snprintf(payload, sizeof(payload),
           "C,%u,%u,%u", pulses, valuePhp, accepted ? 1 : 0);
  ++eventSequence;

  coinEventCharacteristic->setValue(
      reinterpret_cast<const uint8_t*>(payload), strlen(payload));
  if (centralConnected) {
    coinEventCharacteristic->notify();
  }

  if (accepted) {
    Serial.printf("Accepted coin event #%lu: %u pulse(s), PHP %u\n",
                  static_cast<unsigned long>(eventSequence), pulses, valuePhp);
  } else {
    Serial.printf("Unknown coin pulse count: %u (not credited)\n", pulses);
  }
}

class ServerCallbacks final : public BLEServerCallbacks {
  void onConnect(BLEServer*) override {
    centralConnected = true;
    statusNeedsUpdate = true;
    Serial.println("Kiosk connected over BLE");
  }

  void onDisconnect(BLEServer*) override {
    centralConnected = false;
    setAcceptorArmed(false);
    portENTER_CRITICAL(&chargeMux);
    hasBatteryReport = false;
    portEXIT_CRITICAL(&chargeMux);
    updateCharger();
    BLEDevice::startAdvertising();
    Serial.println("Kiosk disconnected; acceptor disarmed and charger disabled");
  }
};

class ControlCallbacks final : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic* characteristic) override {
    const auto command = characteristic->getValue();

    if (command == "ARM") {
      setAcceptorArmed(true);
      Serial.println("ARM command received");
    } else if (command == "DISARM") {
      setAcceptorArmed(false);
      Serial.println("DISARM command received");
    } else if (command.startsWith("B,")) {
      if (!parseCompactBatteryCommand(command)) {
        Serial.println("Rejected invalid compact battery report");
      }
    } else {
      StaticJsonDocument<128> request;
      if (deserializeJson(request, command) ||
          !request["op"].is<const char *>() ||
          !request["percent"].is<int>() ||
          !request["startPercent"].is<int>() ||
          !request["stopPercent"].is<int>()) {
        Serial.printf("Ignoring invalid BLE control command (%u bytes)\n",
                      static_cast<unsigned>(command.length()));
        return;
      }

      const char* operation = request["op"];
      if (strcmp(operation, "battery") != 0) {
        Serial.printf("Ignoring unknown BLE control operation: %s\n", operation);
        return;
      }

      if (!reportBattery(
              request["percent"].as<int>(),
              request["startPercent"].as<int>(),
              request["stopPercent"].as<int>())) {
        Serial.println("Rejected invalid battery percentage or charge thresholds");
      }
    }
  }
};

void processCoinInput() {
  uint16_t pulseCount = 0;
  bool armedWhenCompleted = false;
  const uint32_t now = micros();

  portENTER_CRITICAL(&pulseMux);
  if (pendingPulseCount > 0 &&
      static_cast<uint32_t>(now - lastPulseMicros) >= PULSE_TRAIN_GAP_US) {
    pulseCount = pendingPulseCount;
    armedWhenCompleted = acceptorArmed;
    pendingPulseCount = 0;
    lastPulseMicros = 0;
  }
  portEXIT_CRITICAL(&pulseMux);

  if (pulseCount > 0) {
    if (armedWhenCompleted) {
      publishCoinEvent(pulseCount);
    } else {
      Serial.printf("Detected %u coin pulse(s), but ignored: acceptor is DISARMED\n",
                    pulseCount);
    }
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(COIN_INPUT_PIN, INPUT);
  if (USE_COIN_INHIBIT) {
    pinMode(COIN_INHIBIT_PIN, OUTPUT);
    digitalWrite(COIN_INHIBIT_PIN,
                 COIN_INHIBIT_ACTIVE_HIGH ? HIGH : LOW);
  }
  attachInterrupt(digitalPinToInterrupt(COIN_INPUT_PIN), onCoinPulse, COIN_PULSE_EDGE);

  pinMode(CHARGER_PIN, OUTPUT);
  writeChargerState(false);
  Serial.printf("Smart charger ready: pin=%u activeHigh=%u start=%u%% stop=%u%%\n",
                CHARGER_PIN,
                CHARGER_ACTIVE_HIGH ? 1 : 0,
                DEFAULT_CHARGE_START_PERCENT,
                DEFAULT_CHARGE_STOP_PERCENT);

  BLEDevice::init(BLE_DEVICE_NAME);
  BLEDevice::setMTU(128);
  BLEServer* bleServer = BLEDevice::createServer();
  bleServer->setCallbacks(new ServerCallbacks());

  BLEService* service = bleServer->createService(SERVICE_UUID);

  coinEventCharacteristic = service->createCharacteristic(
      COIN_EVENT_UUID,
      BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  coinEventCharacteristic->addDescriptor(new BLE2902());
  coinEventCharacteristic->setValue("{\"type\":\"ready\"}");

  BLECharacteristic* controlCharacteristic = service->createCharacteristic(
      CONTROL_UUID, BLECharacteristic::PROPERTY_WRITE);
  controlCharacteristic->setCallbacks(new ControlCallbacks());

  statusCharacteristic = service->createCharacteristic(
      STATUS_UUID,
      BLECharacteristic::PROPERTY_READ | BLECharacteristic::PROPERTY_NOTIFY);
  statusCharacteristic->addDescriptor(new BLE2902());
  statusCharacteristic->setValue("DISARMED");

  service->start();

  BLEAdvertising* advertising = BLEDevice::getAdvertising();
  advertising->addServiceUUID(SERVICE_UUID);
  advertising->setScanResponse(true);
  advertising->setMinPreferred(0x06);
  advertising->setMinPreferred(0x12);
  BLEDevice::startAdvertising();

  Serial.println();
  Serial.printf("%s ready; BLE advertising started\n", BLE_DEVICE_NAME);
  Serial.println("Connect to the BLE service and write ARM before testing coins.");
  Serial.println("JuanKiosk coin input is GPIO 15 (P15), active-high.");
  if (!USE_COIN_INHIBIT) {
    Serial.println("WARNING: acceptor inhibit is disabled; coins inserted while "
                   "disarmed may still be physically accepted.");
  }
}

void loop() {
  if (statusNeedsUpdate) {
    statusNeedsUpdate = false;
    publishStatus();
  }
  updateCharger();
  processCoinInput();
  delay(5);
}
