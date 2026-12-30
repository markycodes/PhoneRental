# Kiosk provisioning

## License activation

Loop Rental requires a permanent activation code for each Android device
before it opens owner setup, rental, or Admin. In distributor-enabled builds,
the first activation requires internet and uses the device's Android ID. A
distributor assigns a purchased license to the displayed **Device ID** in the
approved portal. The app owner issues the signed code on their trusted PC and
submits it for validation in the admin portal. The distributor then shares
the device-bound code with the customer. The app verifies its Ed25519
signature locally, then asks the backend to confirm and record the first
activation. The activated kiosk works offline afterward.

The signing private key is stored outside the project at
`%LOCALAPPDATA%\LoopRentalKiosk\activation-private.pem`. Keep it backed up and
never commit it, include it in an APK, or share it with customers. The
corresponding public key is embedded in the app and used by the portal to
verify owner-issued codes. The backend never receives the private key. Do not
run `keygen` to replace the current key. If it is lost, previously activated
devices continue working, but new code issuance stops until the signing key
and embedded public key are deliberately rotated.

Activation is permanent; there is no recurring subscription or remote
revocation after successful activation. A factory reset or Android ID change
requires a newly purchased license for the new device ID. Existing devices
with a valid locally stored activation continue running offline. Older
offline activations made before the distributor backend was enabled are not
retroactively included in its usage reports. See
[`DISTRIBUTOR_SETUP.md`](./DISTRIBUTOR_SETUP.md) for backend setup and code
issuance.

Loop Rental uses Android Lock Task Mode to prevent customers from leaving the
kiosk or opening apps that the owner did not enable. Lock Task Mode is only
available after the app has been provisioned as the phone's device owner.

## Before provisioning

- Use a dedicated kiosk phone. Provisioning a device owner generally requires
  a factory reset and removes existing user data. Back up anything important.
- Install the latest APK after resetting the phone. Do not add a Google
  account or enroll another device administrator before provisioning.
- Enable Developer options and USB debugging, connect the phone to the setup
  computer, and authorize the computer.

From a terminal with Android Platform Tools installed, run:

```text
adb devices
adb shell dpm set-device-owner com.anonymous.loopphonerentalkiosk/expo.modules.installedapps.KioskDeviceAdminReceiver
```

The command should report that the component was set as device owner. Open
Loop Rental, register the owner password, then enable the apps and add time
rates in Admin settings. For a managed kiosk, set Loop Rental as the
persistent Home launcher and enable Lock Task kiosk mode. Lock Task remains
active when a rental expires and while the customer is returned to the kiosk;
the owner-password exit flow is required to stop it. Only Loop Rental and the
enabled rental apps are allow-listed.

The Admin **Device Owner controls** are available only after provisioning.
They include Home launcher assignment, Lock Task, boot auto-start, Bluetooth
permission grants for the coin acceptor, system bars/keyguard policies,
Settings visibility, camera, and screen-capture policies. Each restriction is
reversible from Admin; test any option that could limit maintenance access
before using it in production. Android background-start behavior varies, so
the persistent Home launcher is the preferred boot recovery path.

## Wi-Fi management

The Admin **Wi-Fi** page shows the current connection and scans nearby access
points. Android requires Location and Nearby devices permission, and Location
services must be enabled for scans. The app asks for permission only when the
owner starts a scan.

On Android 10 and later, selecting an open, WPA2, or WPA3 network sends its
credentials to Android using the Wi-Fi network suggestion API. Android may
show an approval prompt and controls the final network selection; the app
does not keep the Wi-Fi password. WPA3 connection requests require Android
11 or later. Enterprise, WEP, and other unsupported security types must be
configured in Android Settings. Android may throttle scans, so the list can
temporarily show its latest cached results.

The owner-authenticated exit stops Lock Task and restores the app-managed
restrictions without removing Device Owner enrollment. Back up the phone and
factory-reset it for the supported full Device Owner removal workflow. The
app does not expose an in-app `clearDeviceOwnerApp()` action.

## ESP32 smart charging

The Loop Rental ESP32 sketch reports the Android phone's battery percentage
over BLE every 30 seconds. Set the start and stop battery percentages in Admin
→ Device controls → Smart charging, then save kiosk settings. The charger
output turns on at or below the start percentage and off at or above the stop
percentage; it fails off if battery reports stop for 90 seconds or BLE
disconnects. Defaults are 20% start and 90% stop.

The sketch uses GPIO 32 as an active-high control output, based on the supplied
Photobooth firmware. Verify that this pin and polarity match the actual ESP32
board and charger-control hardware. Connect the GPIO only to a compatible
logic-level enable input or properly rated driver/relay; never connect a
charger, USB supply, battery, or other power load directly to an ESP32 GPIO.
Test the safe-off behavior and charging thresholds with the actual hardware
before deployment. See [`esp32/README.md`](./esp32/README.md) for the BLE
command and wiring precautions.

For setup and UI testing before device-owner provisioning, enable **Testing
Mode** in Admin settings. It allows simulated coin payments and timed test
rentals, but it does not lock Android or restrict access to other apps. Turn
Testing Mode off and provision device-owner mode before accepting customers.

## Attract screen and welcome screen

When idle, the kiosk opens a full-screen attract page with the configured
looping video and centered **TAP TO START** prompt. Tapping it opens the
existing welcome page with the rental rates and coin/start controls. Coin
acceptance can also begin a payment directly from either idle page.

In Admin settings, choose a local video under 100 MB for the welcome-screen
wallpaper. It is copied into the app's persistent storage and plays silently
in a loop on both idle pages. Without a custom video, the attract page uses a
black background. In Admin settings, edit the kiosk display name and optionally
select a PNG, JPEG, or WebP logo (up to 5 MB). The image is copied into this
app's private persistent storage and shown on the welcome page header; it can
be replaced or removed. The welcome page scrolls independently of its
background so its controls remain reachable on smaller displays.

## Device health and security report

The Admin device report reads Android model and version, security patch date,
device-owner and lock-screen status, developer/ADB flags, Lock Task status,
internal storage, Loop Rental app data/cache, and battery status. It is
read-only and intentionally excludes unique device identifiers and account
data. Recommendations are informational; change device settings in Android
Settings. Keep debugging disabled on a production kiosk and maintain free
storage for system and app updates.

If `set-device-owner` reports that the device is already provisioned, has
accounts, or already has an administrator, stop and review the phone's setup
state before proceeding. Do not use device-owner provisioning on a personal
phone. Managed provisioning with an EMM or Android's QR enrollment is an
alternative to the ADB setup path.

## Rental rates

Admin settings can store coin denomination-to-minute mappings. Customers do
not select a time package. When an accepted denomination has no exact rate,
the app scales it proportionally from the nearest configured lower value:
for example, a ₱5 = 10 minute rate credits 40 minutes for ₱20 when no higher
rate applies. The firmware must also map the acceptor's pulse count to the
correct peso value in `esp32/loop_coin_acceptor.ino`.

## In-app APK updates

The update source is built into Loop Rental, so no APK link needs to be entered
in Admin. The current source is a Google Drive file shared as **Anyone with the
link**. To publish a later release, replace the APK in that same Drive file
(keep the file ID/link unchanged) with a build that uses the same signing key
and a higher version code. While the kiosk is idle, the app checks on launch
and resume and every six hours. It does not check or install while a payment or
rental is active. Each APK is validated for the app package, a higher version
code, and the installed signing certificate before it can be offered.

When an update is found, an **UPDATE AVAILABLE** notice offers **UPDATE NOW**
or **LATER**. Later hides that build's notice; a newer build will still be
offered. Update now opens Android's package installer for explicit
administrator confirmation. The app never installs an update automatically.
Android may require the owner to allow installs from Loop Rental in Android
settings. Admin → App updates also has a **Check for updates** button and an
installer action for a verified update. The Admin page has a **Check for
updates** button; it does not show or request the Drive link.

The APK that first adds the updater must be installed once using Android's
normal installer. Later compatible releases are offered while idle. Updates
replace the app without clearing its saved owner password, rates, or enabled
app settings.

## Floating rental timer and automatic return

Before starting a rental, open Admin → Device controls and enable **Floating
rental timer** in Android's **Display over other apps** settings. This special
Android access is separate from runtime permissions and must be granted by an
administrator. Rentals cannot start in the standalone Android app until it is
enabled.

During a rental, Loop Rental runs a foreground timer service and displays a
movable countdown over the selected rental app. The timer uses the same saved
absolute deadline as the kiosk. At timeout, the service attempts to bring Loop
Rental forward, and the app returns to its welcome screen and clears the rental
session. On Android versions or device firmware that restrict background
activity starts, this foreground return behavior must be verified on the actual
kiosk model. Lock Task policies and the persistent Home launcher remain
important safeguards; the timer does not force-close a rental app.

## Limits

Lock Task Mode blocks Home, Recents, notifications, and unapproved apps while
enabled, subject to Android/device firmware behavior. The foreground countdown
continues while a rental app is open. Automatic return at expiry depends on the
Android version, overlay permission, Lock Task configuration, and device
firmware, and must be verified on the actual kiosk. The timer does not force
close third-party apps.
