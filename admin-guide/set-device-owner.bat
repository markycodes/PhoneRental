@echo off
setlocal EnableExtensions EnableDelayedExpansion
title Loop Rental Device Owner Setup

set "APP_PACKAGE=com.anonymous.loopphonerentalkiosk"
set "ADMIN_COMPONENT=expo.modules.installedapps.KioskDeviceAdminReceiver"

echo.
echo  Loop Rental - Device Owner setup
echo  --------------------------------
echo  This script will NOT reset or erase the phone.
echo  Use only on a prepared, dedicated kiosk phone.
echo.

where adb >nul 2>nul
if errorlevel 1 (
  echo ERROR: ADB was not found.
  echo Install Android Platform Tools and add adb.exe to PATH,
  echo or run this script from the platform-tools folder.
  goto :failed
)

set /a DEVICE_COUNT=0
set /a OTHER_STATE_COUNT=0
set "DEVICE_SERIAL="
for /f "skip=1 tokens=1,2" %%A in ('adb devices') do (
  if "%%B"=="device" (
    set /a DEVICE_COUNT+=1
    set "DEVICE_SERIAL=%%A"
  ) else if not "%%B"=="" (
    set /a OTHER_STATE_COUNT+=1
    echo Found device %%A with status %%B.
  )
)

if not "!DEVICE_COUNT!"=="1" (
  echo.
  echo ERROR: Expected exactly one authorized Android device, found !DEVICE_COUNT!.
  echo Run "adb devices", unlock the phone, and accept the USB debugging prompt.
  goto :failed
)

if not "!OTHER_STATE_COUNT!"=="0" (
  echo.
  echo ERROR: One or more connected devices are unauthorized or unavailable.
  echo Disconnect them or authorize each device, then try again.
  goto :failed
)

set "INSTALLED_APK="
for /f "delims=" %%P in ('adb -s "!DEVICE_SERIAL!" shell pm path %APP_PACKAGE% 2^>nul') do (
  set "INSTALLED_APK=%%P"
)

if not defined INSTALLED_APK (
  echo.
  echo ERROR: Loop Rental was not found on the connected phone.
  echo Install the kiosk APK, then run this script again.
  goto :failed
)

echo.
echo Connected device: !DEVICE_SERIAL!
echo Loop Rental package: %APP_PACKAGE%
echo.
echo WARNING: Device Owner enrollment is for dedicated kiosk devices only.
echo Android may reject enrollment if the phone has accounts, another active
echo administrator, or has already completed normal device provisioning.
echo Back up important data and factory-reset the phone before setup.
echo.
choice /C YN /N /M "Set Loop Rental as Device Owner on this phone? [Y/N] "
if errorlevel 2 (
  echo.
  echo Cancelled. No Device Owner command was sent.
  goto :cancelled
)

echo.
echo Sending the Android Device Owner provisioning command...
adb -s "!DEVICE_SERIAL!" shell dpm set-device-owner %APP_PACKAGE%/%ADMIN_COMPONENT%
if errorlevel 1 (
  echo.
  echo ERROR: Android rejected Device Owner provisioning.
  echo Read the ADB error above. Check the phone setup state and try again
  echo only after confirming this is a dedicated, factory-reset device.
  goto :failed
)

echo.
echo Android reported that the Device Owner command completed.
echo Open Loop Rental and confirm Device Owner status in the app.
echo Then enable the persistent Home launcher and Lock Task in Admin.
echo.
goto :success

:cancelled
echo Press any key to close.
pause >nul
exit /b 0

:success
echo Press any key to close.
pause >nul
exit /b 0

:failed
echo.
echo No additional provisioning commands were run.
echo Press any key to close.
pause >nul
exit /b 1
