# ESP32 coin acceptor firmware

`loop_coin_acceptor.ino` is a starting-point Arduino sketch for a BLE-capable
ESP32. It reads accepted coin pulse trains and sends BLE notifications to the
kiosk. It does not lock or unlock a rental phone or operate a dispenser.

## Safety and setup

- Use an ESP32 board with BLE support and the Arduino-ESP32 board package.
- Install the ArduinoJson library in Arduino IDE; the sketch accepts both
  JSON battery reports and a compact fallback for BLE peers that negotiate a
  smaller MTU.
- Install/select the ESP32 board in Arduino IDE, open `loop_coin_acceptor.ino`,
  select the correct board and port, then upload.
- The supplied JuanKiosk board photo is labeled `CoinSlot = P15` and
  `Trigger = High`. The sketch therefore listens on ESP32 GPIO 15 and counts
  rising edges, using the board's coin-slot input interface.
- Confirm that the board revision and its printed pin/trigger settings match
  your unit before uploading. Do not bypass the board's input interface or
  connect a coin acceptor's 5 V or 12 V output directly to an ESP32 GPIO.
  If the board revision differs, follow its documentation for the required
  input pin, polarity, and electrical interface.
- The sketch starts disarmed. By default it only ignores coin pulses while
  disarmed; it does **not** stop the acceptor from physically taking a coin.
  If the acceptor has a supported inhibit input, configure
  `USE_COIN_INHIBIT`, `COIN_INHIBIT_PIN`, and
  `COIN_INHIBIT_ACTIVE_HIGH` from its datasheet and use the required electrical
  interface. Verify the inhibit works before accepting real coins.
- Configure the coin acceptor's pulse output and edit `COIN_MAPPINGS` so each
  pulse count matches the acceptor's actual denomination configuration.
- Tune `PULSE_TRAIN_GAP_US` to the acceptor's timing so pulses for one coin are
  grouped together but separate coins are not merged into one event.
- If the board's trigger setting is changed, change the GPIO interrupt edge
  and input configuration to match it.
- Smart charging uses GPIO 32 as an active-high control output, based on the
  supplied Photobooth firmware. Connect it only to a compatible charger-enable
  input or correctly rated driver/relay; an ESP32 GPIO must never switch USB or
  battery charging current directly. Confirm the actual board's pinout,
  electrical interface, and safe default state before connecting power.
- Loop Rental reports the Android phone battery percentage over BLE every
  30 seconds. The ESP32 enables charging at or below 20%, stops at or above
  90%, and disables the output if reports stop for 90 seconds or the BLE
  connection drops. An administrator can change the start/stop thresholds in
  Loop Rental Admin → Device controls; the saved values are sent to the ESP32
  when the kiosk connects and immediately when changed.

## BLE contract

Device name: `LoopCoinESP32`

| GATT item | UUID | Properties | Use |
| --- | --- | --- | --- |
| Service | `a8b62f00-4c57-4f4d-9c8e-5d8ac2010000` | — | Kiosk coin service |
| Coin event | `a8b62f01-4c57-4f4d-9c8e-5d8ac2010000` | Read, Notify | Compact ASCII coin event |
| Control | `a8b62f02-4c57-4f4d-9c8e-5d8ac2010000` | Write | UTF-8 `ARM`, `DISARM`, or battery JSON |
| Status | `a8b62f03-4c57-4f4d-9c8e-5d8ac2010000` | Read, Notify | `ARMED` or `DISARMED` |

The kiosk must subscribe to Coin event notifications and write `ARM` when a
payment session begins. It should write `DISARM` when payment completes,
cancels, or times out. The ESP32 starts disarmed and also disarms on BLE
disconnect. Pulse trains are logged to Serial whether armed or disarmed, but
only armed pulse trains are sent to the kiosk for credit.

The phone sends battery reports such as
`{"op":"battery","percent":18,"startPercent":20,"stopPercent":90}` through the
same control characteristic (or `B,18,20,90` when BLE MTU is too small).
Smart charging is hysteretic: it starts at or below the start percentage and
remains on until the stop percentage is reached. The Admin-configured
thresholds are persisted on the phone and reported along with battery level.
Missing or invalid battery reports leave charging off.

Example notification (`C,<pulse count>,<PHP value>,<accepted: 1 or 0>`):

```text
C,5,5,1
```

An unconfigured pulse count is reported with accepted `0` and PHP value `0`;
the kiosk must not credit it. The pulse count is finalized after a 300 ms gap.
Adjust that gap to the acceptor datasheet/configuration. The compact format
fits the default BLE notification payload without requiring a larger MTU.

## Integration status

The Android kiosk build detects installed launcher apps, displays their icons,
and can launch enabled apps during a shared paid rental session. The owner
password is verified using a salted password hash protected by Android
Keystore-backed encryption.

The Android kiosk build scans for the `LoopCoinESP32` service, subscribes to
coin and status notifications, and sends `ARM` when the customer opens
payment and `DISARM` when payment is completed or cancelled. It waits for the
ESP32 to confirm the armed state and credits only accepted events with a valid
pulse count and PHP value. The app shows the coin-slot connection state in its
header and footer, plus the acceptor's armed state during payment. If the
ESP32 reports an unmapped pulse count, the payment screen displays that count
so `COIN_MAPPINGS` can be corrected. Development builds show simulated coin
buttons only while the BLE coin slot is disconnected. Browser preview cannot
exercise the ESP32 BLE connection.

The rental deadline is saved as an absolute time, so rental time continues to
elapse while the app is in the background and is recalculated when the kiosk
returns to the foreground or restarts. A regular Android app cannot
force-close another app, reliably display its own expiry screen over another
app, set the system lock-screen wallpaper, or lock the device at expiry.
Enforcing expiry while another app is in front requires Android
device-owner/kiosk management. No external timer is required for the
countdown.

This BLE contract is a prototype and has no pairing/authentication. Do not
deploy it for unattended or public payments until the BLE link is secured and
the transaction flow has been tested against the actual coin acceptor.
