# Loop Rental Phone Kiosk

Loop Rental is an Expo / React Native app with an Android Device Owner
integration for dedicated phone-rental kiosks. Device Owner enrollment is
required for Android Lock Task and system-management controls. Testing Mode is
for UI and timer checks only; it does not secure the device.

## Android kiosk setup

1. Back up any needed data, then factory-reset a dedicated kiosk phone before
   beginning if it was already provisioned or has another Device Owner.
2. Complete initial Android setup without adding a Google account or another
   device administrator. Device Owner provisioning must happen before the
   device is fully provisioned.
3. Enable Developer options and USB debugging, connect the phone, and approve
   the computer's debugging prompt.
4. Use Android Platform Tools to install Loop Rental:

   ```text
   adb devices
   adb install dist\Loop-Rental-Kiosk.apk
   ```

   Open the app, send the displayed Device ID to the app owner, and enter the
   permanent activation code they issue. Do this after the factory reset; a
   reset changes the device ID.
5. Set Loop Rental as Device Owner:

   ```text
   adb shell dpm set-device-owner com.anonymous.loopphonerentalkiosk/expo.modules.installedapps.KioskDeviceAdminReceiver
   ```

6. Create the owner password in Loop Rental. In **Admin settings**,
   enable **Set as default Home launcher** and **Enable Lock Task kiosk mode**.
   In **Device controls**, also enable the **Floating rental timer** special
   access in Android's **Display over other apps** settings. Enable auto-start
   and other device restrictions only as required for this dedicated phone.
7. Configure the allowed rental apps, coin rates, and optional welcome video.
   Confirm the coin acceptor and test a complete rental, including the
   floating timer and automatic return from an allowed rental app, before
   deployment.

When idle, the kiosk first shows a full-screen looping video with a centered
**TAP TO START** prompt. Tapping opens the existing rental welcome page; coin
acceptance can also start payment directly from either idle page.

The floating rental timer is a foreground service that displays a draggable
countdown over the selected app. It uses the rental's saved deadline and
attempts to bring Loop Rental back to its welcome screen when time expires.
Android background-activity restrictions and device firmware can affect the
automatic return, so verify this behavior on the actual kiosk model.

The app's owner-authenticated **Exit kiosk mode** action stops Lock Task and
restores the app-managed system restrictions. It deliberately leaves Loop
Rental enrolled as Device Owner. The supported full unenrollment path is to
factory-reset the phone; back up data first.

Loop Rental uses permanent device-bound licenses. The first activation in
new online-enabled app builds requires internet so the distributor portal can
record the device; the activated kiosk runs offline afterward. See the
[activation and kiosk setup guide](./KIOSK_SETUP.md) and
[distributor backend setup](./DISTRIBUTOR_SETUP.md). The private signing key
remains on the trusted owner computer; administrators issue codes locally and
submit them to the portal for signature validation.

Device Owner mode is powerful. Use a dedicated device, keep the owner password
private, and do not hide Android Settings or disable the keyguard until the
recovery flow has been tested on that device. The Admin Wi-Fi page requests
Location and Nearby devices access only when scanning for networks; Android
requires this access to reveal nearby Wi-Fi names. Loop Rental does not store
Wi-Fi passwords. On Android 10 and later, saved connections are sent to
Android as network suggestions, and the system decides when to connect.
Enterprise and unsupported security types must be configured in Android
Settings. The app does not grant unrelated permissions. Available app updates
are shown while the kiosk is idle; an administrator must tap **Update now**
and complete Android's installer flow. The Admin page provides a
**Check for updates** button; the Google Drive source is built in and no link
needs to be entered. To publish a later release, replace the APK in the same
Google Drive file with a higher-version build signed by the same key.

## Setup guide website

Open [`admin-guide/index.html`](./admin-guide/index.html) in a browser or serve
the `admin-guide/` folder as a static site. It includes provisioning steps,
control explanations, troubleshooting, and FAQs.
For ADB connection checks and the guarded Windows Device Owner helper, open
[`admin-guide/debugging.html`](./admin-guide/debugging.html). Its setup button
downloads [`set-device-owner.bat`](./admin-guide/set-device-owner.bat), which
must be run on the connected Windows setup computer.
The website's download buttons expect a signed release APK at
`dist/Loop-Rental-Kiosk.apk`; copy the release artifact there before publishing
the guide and APK together.

## Customer and distributor website

Publish the contents of [`website/`](./website/index.html) as a separate
static site for product information, distributor registration, and the
approved distributor portal. Supabase and Stripe setup, admin approval,
checkout, and online device activation are described in
[`DISTRIBUTOR_SETUP.md`](./DISTRIBUTOR_SETUP.md).

## Additional guides

- [Detailed kiosk, rates, wallpaper, diagnostics, and update notes](./KIOSK_SETUP.md)
- [Static administrator setup guide](./admin-guide/index.html)

## Development and validation

Install the project's locked dependencies with `npm ci`, then run:

```text
npm run lint
npx tsc --noEmit
```

Build and test the native Android app on a physical device. The `android/`
project is Expo-generated; native behavior is configured through the local
module and Expo config plugin, then regenerated with Expo prebuild.
