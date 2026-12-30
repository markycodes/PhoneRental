package expo.modules.installedapps

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.ScanCallback
import android.bluetooth.le.ScanFilter
import android.bluetooth.le.ScanResult
import android.bluetooth.le.ScanSettings
import android.app.ActivityManager
import android.app.KeyguardManager
import android.app.admin.DevicePolicyManager
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.content.pm.PackageInfo
import android.location.LocationManager
import android.os.BatteryManager
import android.net.ConnectivityManager
import android.net.Uri
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.net.wifi.WifiNetworkSuggestion
import android.graphics.Bitmap
import android.graphics.Canvas
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.FileProvider
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.interfaces.permissions.Permissions
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.FileOutputStream
import java.nio.ByteBuffer
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Locale
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.PBEKeySpec

private const val OWNER_CREDENTIALS = "owner_credentials"
private const val OWNER_KEY_ALIAS = "loop_owner_credential_key"
private const val ACTIVATION_KEY_ALIAS = "loop_activation_code_key"
private const val ACTIVATION_CODE_PREFERENCE = "activation_code"
private const val PASSWORD_ITERATIONS = 310_000
private const val PASSWORD_SALT_SIZE = 16
private const val PASSWORD_HASH_SIZE = 32
private const val APP_ICON_SIZE = 96
private const val COIN_SERVICE_UUID = "a8b62f00-4c57-4f4d-9c8e-5d8ac2010000"
private const val COIN_EVENT_UUID = "a8b62f01-4c57-4f4d-9c8e-5d8ac2010000"
private const val COIN_CONTROL_UUID = "a8b62f02-4c57-4f4d-9c8e-5d8ac2010000"
private const val COIN_STATUS_UUID = "a8b62f03-4c57-4f4d-9c8e-5d8ac2010000"
private const val CCCD_UUID = "00002902-0000-1000-8000-00805f9b34fb"
private const val SCAN_TIMEOUT_MS = 15_000L
private const val BATTERY_REPORT_INTERVAL_MS = 30_000L
private const val DEFAULT_CHARGE_START_PERCENT = 20
private const val DEFAULT_CHARGE_STOP_PERCENT = 90
private const val MAX_UPDATE_APK_BYTES = 250L * 1024L * 1024L

class InstalledAppsModule : Module() {
  private val mainHandler = Handler(Looper.getMainLooper())
  @Volatile private var coinSlotState = "disconnected"
  @Volatile private var coinSlotDetail = "Coin slot not connected."
  @Volatile private var acceptorArmed: Boolean? = null
  @Volatile private var coinNegotiatedMtu = 23
  @Volatile private var chargeStartPercent = DEFAULT_CHARGE_START_PERCENT
  @Volatile private var chargeStopPercent = DEFAULT_CHARGE_STOP_PERCENT
  private var bluetoothGatt: BluetoothGatt? = null
  private var coinEventCharacteristic: BluetoothGattCharacteristic? = null
  private var coinControlCharacteristic: BluetoothGattCharacteristic? = null
  private var coinStatusCharacteristic: BluetoothGattCharacteristic? = null
  private var coinScanner: android.bluetooth.le.BluetoothLeScanner? = null
  private var scanCallback: ScanCallback? = null
  private var scanTimeout: Runnable? = null
  private var armCommandTimeout: Runnable? = null
  private var batteryReportRunnable: Runnable? = null
  private var pendingArmCommand: expo.modules.kotlin.Promise? = null
  private var requestedArmedState: Boolean? = null
  @Volatile private var coinControlWriteInProgress = false
  private val coinControlWriteLock = Any()
  private val pendingCoinEvents = mutableListOf<Map<String, Any>>()

  override fun definition() = ModuleDefinition {
    Name("InstalledApps")
    Events("coinSlotStatus")

    AsyncFunction("getInstalledApps") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val packageManager = context.packageManager
      val launcherIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)

      packageManager.queryIntentActivities(launcherIntent, 0)
        .asSequence()
        .filter { result ->
          val activity = result.activityInfo
          activity != null &&
            activity.enabled &&
            activity.packageName != context.packageName
        }
        .map { result ->
          val activity = result.activityInfo
          mapOf(
            "name" to (result.loadLabel(packageManager)?.toString()?.trim().takeUnless { it.isNullOrEmpty() }
              ?: activity.packageName),
            "packageName" to activity.packageName,
            "iconBase64" to encodeIcon(result.loadIcon(packageManager))
          )
        }
        .distinctBy { it["packageName"] }
        .sortedBy { it["name"]?.lowercase(Locale.ROOT) }
        .toList()
    }

    AsyncFunction("launchApp") { packageName: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val launchIntent = context.packageManager.getLaunchIntentForPackage(packageName)
        ?: throw IllegalArgumentException("The app is no longer installed or cannot be opened.")
      launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
      context.startActivity(launchIntent)
    }

    AsyncFunction("canDrawRentalTimerOverlay") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      Settings.canDrawOverlays(context)
    }

    AsyncFunction("requestRentalTimerOverlayPermission") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val activity = appContext.currentActivity
        ?: throw IllegalStateException("Open Admin on the kiosk before changing overlay permission.")
      if (!Settings.canDrawOverlays(context)) {
        val permissionIntent = Intent(
          Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
          Uri.parse("package:${context.packageName}")
        )
        activity.startActivity(permissionIntent)
      }
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("startRentalTimerOverlay") { deadlineMs: Double ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val deadline = deadlineMs.toLong()
      require(deadline > System.currentTimeMillis()) {
        "The rental timer deadline must be in the future."
      }
      check(Settings.canDrawOverlays(context)) {
        "Allow Loop Rental to display over other apps before starting a rental."
      }
      val serviceIntent = Intent(context, RentalTimerOverlayService::class.java)
        .setAction(RentalTimerOverlayService.ACTION_START)
        .putExtra(RentalTimerOverlayService.EXTRA_DEADLINE_MS, deadline)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(serviceIntent)
      } else {
        context.startService(serviceIntent)
      }
      true
    }

    AsyncFunction("stopRentalTimerOverlay") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      context.stopService(Intent(context, RentalTimerOverlayService::class.java))
      context.getSharedPreferences(RentalTimerOverlayService.PREFERENCES_NAME, Context.MODE_PRIVATE)
        .edit()
        .remove(RentalTimerOverlayService.KEY_DEADLINE_MS)
        .apply()
      true
    }

    AsyncFunction("isDeviceOwner") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      context.getSystemService(DevicePolicyManager::class.java)
        ?.isDeviceOwnerApp(context.packageName) == true
    }

    AsyncFunction("getDeviceOwnerControls") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val manager = KioskManager(context)
      appContext.currentActivity?.let { activity -> manager.restoreImmersiveUi(activity) }
      manager.controls()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setDefaultLauncher") { enabled: Boolean ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      KioskManager(context).setDefaultLauncher(enabled)
      true
    }

    AsyncFunction("setAutoStartOnBoot") { enabled: Boolean ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      KioskManager(context).setAutoStartOnBoot(enabled)
      true
    }

    AsyncFunction("setDeviceKioskMode") { enabled: Boolean, packageNames: List<String> ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val activity = appContext.currentActivity
        ?: throw IllegalStateException("The kiosk activity is not available.")
      KioskManager(context).setKioskMode(activity, enabled, packageNames)
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setDeviceSystemUiPolicy") {
        hideStatusBar: Boolean,
        hideNavigationBar: Boolean,
        disableKeyguard: Boolean ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val activity = appContext.currentActivity
        ?: throw IllegalStateException("The kiosk activity is not available.")
      KioskManager(context).setSystemUiPolicy(
        activity,
        hideStatusBar,
        hideNavigationBar,
        disableKeyguard
      )
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("setSettingsAppHidden") { hidden: Boolean ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      KioskManager(context).setSettingsAppHidden(hidden)
      true
    }

    AsyncFunction("setCameraDisabled") { disabled: Boolean ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      KioskManager(context).setCameraDisabled(disabled)
      true
    }

    AsyncFunction("setScreenCaptureDisabled") { disabled: Boolean ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      KioskManager(context).setScreenCaptureDisabled(disabled)
      true
    }

    AsyncFunction("grantRequiredRuntimePermissions") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val manager = KioskManager(context)
      manager.requireDeviceOwner()
      val permissions = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        listOf(
          Manifest.permission.BLUETOOTH_SCAN,
          Manifest.permission.BLUETOOTH_CONNECT
        )
      } else {
        listOf(Manifest.permission.ACCESS_FINE_LOCATION)
      }
      val policyManager = context.getSystemService(DevicePolicyManager::class.java)
        ?: throw IllegalStateException("Android device policy is unavailable.")
      val admin = ComponentName(context, KioskDeviceAdminReceiver::class.java)
      val results = permissions.map { permission ->
        val result = policyManager.setPermissionGrantState(
            admin,
            context.packageName,
            permission,
            DevicePolicyManager.PERMISSION_GRANT_STATE_GRANTED
          )
        check(result) { "Android rejected the runtime permission grant for $permission." }
        mapOf(
          "permission" to permission,
          "granted" to (context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED)
        )
      }
      check(results.all { it["granted"] == true }) {
        "Android did not confirm all required Bluetooth permissions."
      }
      results
    }

    AsyncFunction("exitDeviceKiosk") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val activity = appContext.currentActivity
        ?: throw IllegalStateException("The kiosk activity is not available.")
      KioskManager(context).exitKiosk(activity)
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getDeviceDiagnostics") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val packageManager = context.packageManager
      val devicePolicyManager = context.getSystemService(DevicePolicyManager::class.java)
      val admin = ComponentName(context, KioskDeviceAdminReceiver::class.java)
      val keyguardManager = context.getSystemService(KeyguardManager::class.java)
      val activityManager = context.getSystemService(ActivityManager::class.java)
      val batteryManager = context.getSystemService(BatteryManager::class.java)
      val packageInfo = packageManager.getPackageInfo(context.packageName, 0)
      val storage = StatFs(Environment.getDataDirectory().absolutePath)
      val batteryCapacity = batteryManager?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
      val batteryIntent = context.registerReceiver(
        null,
        android.content.IntentFilter(Intent.ACTION_BATTERY_CHANGED)
      )
      val batteryStatus = batteryIntent?.getIntExtra(BatteryManager.EXTRA_STATUS, -1) ?: -1
      val batteryTemperatureTenths = batteryIntent?.getIntExtra(BatteryManager.EXTRA_TEMPERATURE, -1) ?: -1
      val packageVersionCode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        packageInfo.longVersionCode
      } else {
        @Suppress("DEPRECATION")
        packageInfo.versionCode.toLong()
      }
      val lockTaskState = when (activityManager?.lockTaskModeState) {
        ActivityManager.LOCK_TASK_MODE_LOCKED -> "Locked"
        ActivityManager.LOCK_TASK_MODE_PINNED -> "Pinned"
        else -> "Off"
      }
      mapOf(
        "manufacturer" to Build.MANUFACTURER.orEmpty(),
        "model" to Build.MODEL.orEmpty(),
        "brand" to Build.BRAND.orEmpty(),
        "device" to Build.DEVICE.orEmpty(),
        "androidVersion" to Build.VERSION.RELEASE.orEmpty(),
        "androidApi" to Build.VERSION.SDK_INT,
        "securityPatch" to Build.VERSION.SECURITY_PATCH.orEmpty(),
        "appVersion" to (packageInfo.versionName ?: "Unknown"),
        "appVersionCode" to packageVersionCode,
        "deviceOwner" to (devicePolicyManager?.isDeviceOwnerApp(context.packageName) == true),
        "deviceAdminActive" to (devicePolicyManager?.isAdminActive(admin) == true),
        "secureLockScreen" to (keyguardManager?.isDeviceSecure == true),
        "developerOptionsEnabled" to (
          Settings.Global.getInt(context.contentResolver, Settings.Global.DEVELOPMENT_SETTINGS_ENABLED, 0) == 1
        ),
        "adbEnabled" to (
          Settings.Global.getInt(context.contentResolver, Settings.Global.ADB_ENABLED, 0) == 1
        ),
        "deviceProvisioned" to (
          Settings.Global.getInt(context.contentResolver, Settings.Global.DEVICE_PROVISIONED, 0) == 1
        ),
        "lockTaskState" to lockTaskState,
        "totalStorageBytes" to (storage.blockCountLong * storage.blockSizeLong),
        "freeStorageBytes" to (storage.availableBlocksLong * storage.blockSizeLong),
        "appDataBytes" to directorySize(context.filesDir),
        "appCacheBytes" to directorySize(context.cacheDir),
        "batteryPercent" to batteryCapacity,
        "batteryCharging" to (
          batteryStatus == BatteryManager.BATTERY_STATUS_CHARGING ||
            batteryStatus == BatteryManager.BATTERY_STATUS_FULL
        ),
        "batteryTemperatureC" to if (batteryTemperatureTenths >= 0) batteryTemperatureTenths / 10.0 else -1.0
      )
    }

    AsyncFunction("requestWifiPermissions") { promise: Promise ->
      val context = appContext.reactContext
      val permissionsManager = appContext.permissions
      if (context == null || permissionsManager == null) {
        promise.reject("E_NO_PERMISSIONS", "Android permission manager is unavailable.", null)
        return@AsyncFunction
      }
      val permissions = mutableListOf(Manifest.permission.ACCESS_FINE_LOCATION)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        permissions.add(Manifest.permission.NEARBY_WIFI_DEVICES)
      }
      if (permissionsManager.hasGrantedPermissions(*permissions.toTypedArray())) {
        promise.resolve(true)
      } else {
        Permissions.askForPermissionsWithPermissionsManager(
          permissionsManager,
          object : Promise {
            override fun resolve(value: Any?) {
              promise.resolve(permissionsManager.hasGrantedPermissions(*permissions.toTypedArray()))
            }

            override fun reject(code: String?, message: String?, cause: Throwable?) {
              promise.reject(code, message, cause)
            }
          },
          *permissions.toTypedArray()
        )
      }
    }

    AsyncFunction("getWifiStatus") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      getWifiStatus(context)
    }

    AsyncFunction("scanWifiNetworks") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      scanWifiNetworks(context)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("suggestWifiNetwork") {
        ssid: String,
        password: String,
        security: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      suggestWifiNetwork(context, ssid, password, security)
    }

    AsyncFunction("startKioskMode") { packageNames: List<String> ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val activity = appContext.currentActivity
        ?: throw IllegalStateException("The kiosk activity is not available.")
      val policyManager = context.getSystemService(DevicePolicyManager::class.java)
        ?: throw IllegalStateException("Android device policy is unavailable.")
      check(policyManager.isDeviceOwnerApp(context.packageName)) {
        "True kiosk mode requires this app to be provisioned as the device owner."
      }
      val admin = ComponentName(context, KioskDeviceAdminReceiver::class.java)
      val allowedPackages = (packageNames + context.packageName).distinct()
      allowedPackages.forEach { packageName ->
        context.packageManager.getApplicationInfo(packageName, 0)
      }
      policyManager.setLockTaskPackages(admin, allowedPackages.toTypedArray())
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
        policyManager.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
      }
      val activityManager = context.getSystemService(ActivityManager::class.java)
        ?: throw IllegalStateException("Android activity management is unavailable.")
      if (activityManager.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_LOCKED) {
        activity.startLockTask()
      }
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stopKioskMode") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val activity = appContext.currentActivity
        ?: throw IllegalStateException("The kiosk activity is not available.")
      val activityManager = context.getSystemService(ActivityManager::class.java)
        ?: throw IllegalStateException("Android activity management is unavailable.")
      if (activityManager.lockTaskModeState == ActivityManager.LOCK_TASK_MODE_LOCKED) {
        activity.stopLockTask()
      }
      true
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("getPreparedAppUpdate") {
      getPreparedAppUpdate()
    }

    AsyncFunction("prepareAppUpdate") { url: String ->
      prepareAppUpdate(url)
    }

    AsyncFunction("openPreparedAppUpdate") {
      openPreparedAppUpdate()
    }

    AsyncFunction("hasOwnerPassword") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      context.getSharedPreferences(OWNER_CREDENTIALS, 0).contains("credential")
    }

    AsyncFunction("getActivationDeviceId") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
        ?.takeIf { it.isNotBlank() }
        ?: throw IllegalStateException("Android did not provide a device activation ID.")
    }

    AsyncFunction("getStoredActivationCode") {
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val stored = context.getSharedPreferences(OWNER_CREDENTIALS, 0)
        .getString(ACTIVATION_CODE_PREFERENCE, null)
        ?: return@AsyncFunction null
      val encrypted = Base64.decode(stored, Base64.NO_WRAP)
      String(decryptCredential(encrypted, ACTIVATION_KEY_ALIAS), Charsets.UTF_8)
    }

    AsyncFunction("storeActivationCode") { code: String ->
      require(code.length in 80..160 && code.matches(Regex("[A-Za-z0-9_+/=-]+"))) {
        "The activation code format is invalid."
      }
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val encrypted = encryptCredential(code.toByteArray(Charsets.UTF_8), ACTIVATION_KEY_ALIAS)
      check(
        context.getSharedPreferences(OWNER_CREDENTIALS, 0)
          .edit()
          .putString(ACTIVATION_CODE_PREFERENCE, Base64.encodeToString(encrypted, Base64.NO_WRAP))
          .commit()
      ) {
        "Unable to store the device activation securely."
      }
      true
    }

    AsyncFunction("registerOwnerPassword") { password: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      require(password.length in 8..128) { "Use a password between 8 and 128 characters." }
      val preferences = context.getSharedPreferences(OWNER_CREDENTIALS, 0)
      check(!preferences.contains("credential")) { "The owner password is already registered." }

      val salt = ByteArray(PASSWORD_SALT_SIZE).also { SecureRandom().nextBytes(it) }
      val passwordHash = derivePasswordHash(password, salt)
      val payload = ByteBuffer.allocate(PASSWORD_SALT_SIZE + PASSWORD_HASH_SIZE)
        .put(salt)
        .put(passwordHash)
        .array()
      val encryptedCredential = encryptCredential(payload)
      check(preferences.edit().putString("credential", Base64.encodeToString(encryptedCredential, Base64.NO_WRAP)).commit()) {
        "Unable to save the owner password securely."
      }
      true
    }

    AsyncFunction("verifyOwnerPassword") { password: String ->
      val context = appContext.reactContext
        ?: throw IllegalStateException("The Android application context is unavailable.")
      val encodedCredential = context.getSharedPreferences(OWNER_CREDENTIALS, 0)
        .getString("credential", null)
        ?: throw IllegalStateException("The owner password has not been registered.")
      val encryptedCredential = Base64.decode(encodedCredential, Base64.NO_WRAP)
      val payload = decryptCredential(encryptedCredential)
      check(payload.size == PASSWORD_SALT_SIZE + PASSWORD_HASH_SIZE) {
        "The saved owner credential is invalid."
      }
      val salt = payload.copyOfRange(0, PASSWORD_SALT_SIZE)
      val expectedHash = payload.copyOfRange(PASSWORD_SALT_SIZE, payload.size)
      val actualHash = derivePasswordHash(password, salt)
      MessageDigest.isEqual(actualHash, expectedHash)
    }

    AsyncFunction("connectCoinSlot") { promise: expo.modules.kotlin.Promise ->
      val permissions = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        arrayOf(Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT)
      } else {
        arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
      }
      val permissionsManager = appContext.permissions
      if (permissionsManager == null) {
        promise.reject("E_NO_PERMISSIONS", "Android permission manager is unavailable.", null)
        return@AsyncFunction
      }

      if (permissionsManager.hasGrantedPermissions(*permissions)) {
        startCoinSlotScan(promise)
      } else {
        Permissions.askForPermissionsWithPermissionsManager(
          permissionsManager,
          object : expo.modules.kotlin.Promise {
            override fun resolve(value: Any?) {
              if (permissionsManager.hasGrantedPermissions(*permissions)) {
                startCoinSlotScan(promise)
              } else {
                setCoinSlotState("permissionDenied", "Bluetooth permission is required to connect to the coin slot.")
                promise.resolve(false)
              }
            }

            override fun reject(code: String?, message: String?, cause: Throwable?) {
              promise.reject(code, message, cause)
            }
          },
          *permissions
        )
      }
    }

    AsyncFunction("getCoinSlotState") {
      mapOf(
        "state" to coinSlotState,
        "detail" to coinSlotDetail,
        "acceptorArmed" to (acceptorArmed == true),
        "armedStateKnown" to (acceptorArmed != null)
      )
    }

    AsyncFunction("readCoinEvents") {
      synchronized(pendingCoinEvents) {
        val events = pendingCoinEvents.toList()
        pendingCoinEvents.clear()
        events
      }
    }

    AsyncFunction("setCoinAcceptorArmed") { armed: Boolean, promise: expo.modules.kotlin.Promise ->
      val characteristic = coinControlCharacteristic
      if (characteristic == null) {
        promise.reject("E_COIN_SLOT_DISCONNECTED", "The coin slot is not connected.", null)
        return@AsyncFunction
      }
      if (pendingArmCommand != null) {
        promise.reject("E_COIN_COMMAND_BUSY", "A coin acceptor command is already in progress.", null)
        return@AsyncFunction
      }
      val status = coinStatusCharacteristic
      if (status == null) {
        promise.reject("E_COIN_STATUS_UNAVAILABLE", "The coin acceptor status characteristic is unavailable.", null)
        return@AsyncFunction
      }
      val command = if (armed) "ARM" else "DISARM"
      pendingArmCommand = promise
      requestedArmedState = armed
      try {
        if (!tryWriteCoinControl(characteristic, command.toByteArray(Charsets.UTF_8))) {
          pendingArmCommand = null
          requestedArmedState = null
          promise.reject(
            "E_COIN_COMMAND_BUSY",
            "The ESP32 is processing another BLE control write. Try again shortly.",
            null
          )
          return@AsyncFunction
        }
        setCoinSlotState("connected", "Sending $command command; waiting for ESP32 confirmation.")
        val timeout = Runnable {
          val pending = pendingArmCommand ?: return@Runnable
          pendingArmCommand = null
          requestedArmedState = null
          armCommandTimeout = null
          pending.reject(
            "E_COIN_COMMAND_TIMEOUT",
            "The ESP32 did not confirm the ${command} command. Check the coin acceptor firmware.",
            null
          )
          setCoinSlotState("connected", "Connected, but the ESP32 did not confirm $command.")
        }
        armCommandTimeout = timeout
        mainHandler.postDelayed(timeout, 3_000L)
      } catch (error: Exception) {
        synchronized(coinControlWriteLock) {
          coinControlWriteInProgress = false
        }
        pendingArmCommand = null
        requestedArmedState = null
        promise.reject("E_COIN_COMMAND_WRITE", error.message, error)
        setCoinSlotState("error", error.message ?: "Unable to send the coin acceptor command.")
      }
    }

    AsyncFunction("setSmartChargingThresholds") { startPercent: Int, stopPercent: Int ->
      require(startPercent in 0..99 && stopPercent in 1..100 && startPercent < stopPercent) {
        "Charging start must be 0–99%, stop must be 1–100%, and start must be lower than stop."
      }
      chargeStartPercent = startPercent
      chargeStopPercent = stopPercent
      sendCurrentBatteryReport()
      true
    }

    OnDestroy {
      stopCoinSlotScan()
      armCommandTimeout?.let(mainHandler::removeCallbacks)
      batteryReportRunnable?.let(mainHandler::removeCallbacks)
      batteryReportRunnable = null
      pendingArmCommand?.reject("E_MODULE_DESTROYED", "The kiosk module was closed.", null)
      pendingArmCommand = null
      bluetoothGatt?.disconnect()
      bluetoothGatt?.close()
      bluetoothGatt = null
    }
  }

  @SuppressLint("MissingPermission")
  private fun getWifiStatus(context: Context): Map<String, Any?> {
    val wifiManager = context.applicationContext.getSystemService(WifiManager::class.java)
      ?: throw IllegalStateException("Android Wi-Fi service is unavailable.")
    val connectivityManager = context.getSystemService(ConnectivityManager::class.java)
      ?: throw IllegalStateException("Android connectivity service is unavailable.")
    val activeNetwork = connectivityManager.activeNetwork
    val capabilities = activeNetwork?.let(connectivityManager::getNetworkCapabilities)
    val connected = capabilities?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) == true
    val wifiInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      capabilities?.transportInfo as? WifiInfo
    } else {
      @Suppress("DEPRECATION")
      wifiManager.connectionInfo
    }
    val hasLocationPermission =
      context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
    val locationManager = context.getSystemService(LocationManager::class.java)
    val locationEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      locationManager?.isLocationEnabled == true
    } else {
      Settings.Secure.getInt(
        context.contentResolver,
        Settings.Secure.LOCATION_MODE,
        Settings.Secure.LOCATION_MODE_OFF
      ) != Settings.Secure.LOCATION_MODE_OFF
    }
    val visibleSsid = if (hasLocationPermission && locationEnabled) {
      wifiInfo?.ssid
        ?.takeUnless { it.isNullOrBlank() || it == WifiManager.UNKNOWN_SSID }
        ?.removeSurrounding("\"")
    } else {
      null
    }
    val ipAddress = if (hasLocationPermission && locationEnabled) {
      wifiInfo?.ipAddress?.takeIf { it != 0 }?.let { address ->
        "${address and 0xff}.${address shr 8 and 0xff}.${address shr 16 and 0xff}.${address shr 24 and 0xff}"
      }
    } else {
      null
    }
    return mapOf(
      "wifiEnabled" to wifiManager.isWifiEnabled,
      "connected" to connected,
      "ssid" to visibleSsid,
      "ipAddress" to ipAddress,
      "linkSpeedMbps" to wifiInfo?.linkSpeed?.takeIf { it >= 0 },
      "ssidAccessAvailable" to (hasLocationPermission && locationEnabled)
    )
  }

  @SuppressLint("MissingPermission")
  private fun scanWifiNetworks(context: Context): Map<String, Any> {
    check(context.checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
      "Location permission is needed to scan nearby Wi-Fi networks."
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      check(context.checkSelfPermission(Manifest.permission.NEARBY_WIFI_DEVICES) == PackageManager.PERMISSION_GRANTED) {
        "Nearby devices permission is needed to scan Wi-Fi networks on this Android version."
      }
    }
    val locationManager = context.getSystemService(LocationManager::class.java)
      ?: throw IllegalStateException("Android location service is unavailable.")
    val locationEnabled = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      locationManager.isLocationEnabled
    } else {
      Settings.Secure.getInt(
        context.contentResolver,
        Settings.Secure.LOCATION_MODE,
        Settings.Secure.LOCATION_MODE_OFF
      ) != Settings.Secure.LOCATION_MODE_OFF
    }
    check(locationEnabled) { "Turn on Android Location to scan for Wi-Fi networks." }
    val wifiManager = context.applicationContext.getSystemService(WifiManager::class.java)
      ?: throw IllegalStateException("Android Wi-Fi service is unavailable.")
    check(wifiManager.isWifiEnabled) {
      "Turn on Wi-Fi in Android before scanning for networks."
    }
    val scanRequested = wifiManager.startScan()
    val networks = wifiManager.scanResults
      .asSequence()
      .filter { result ->
        result.SSID.isNotBlank() && result.SSID != WifiManager.UNKNOWN_SSID
      }
      .sortedByDescending { it.level }
      .distinctBy { it.SSID }
      .map { result ->
        val capabilities = result.capabilities.uppercase(Locale.ROOT)
        val security = when {
          capabilities.contains("EAP") -> "enterprise"
          capabilities.contains("SAE") -> "wpa3"
          capabilities.contains("PSK") -> "wpa2"
          capabilities.contains("WEP") || capabilities.contains("OWE") -> "unsupported"
          else -> "open"
        }
        mapOf(
          "ssid" to result.SSID,
          "security" to security,
          "signalDbm" to result.level,
          "frequencyMhz" to result.frequency
        )
      }
      .toList()
    return mapOf(
      "networks" to networks,
      "scanRequested" to scanRequested,
      "detail" to if (scanRequested) {
        "Android accepted the scan request. Results show the latest available scan and may update after a short delay."
      } else {
        "Android did not start a fresh scan, often due to scan limits. Showing its latest available results."
      }
    )
  }

  private fun suggestWifiNetwork(
    context: Context,
    ssid: String,
    password: String,
    security: String
  ): String {
    check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      "Saved Wi-Fi connection requests require Android 10 or later. Use Android Wi-Fi settings on this device."
    }
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      check(context.checkSelfPermission(Manifest.permission.NEARBY_WIFI_DEVICES) == PackageManager.PERMISSION_GRANTED) {
        "Nearby devices permission is needed to request this Wi-Fi connection."
      }
    }
    val cleanSsid = ssid.trim()
    require(cleanSsid.isNotEmpty()) { "Select a Wi-Fi network first." }
    val builder = WifiNetworkSuggestion.Builder().setSsid(cleanSsid)
      .setIsAppInteractionRequired(true)
    when (security) {
      "open" -> require(password.isEmpty()) { "An open Wi-Fi network does not use a password." }
      "wpa2" -> {
        require(password.length in 8..63) { "WPA2 passwords must be 8–63 characters." }
        builder.setWpa2Passphrase(password)
      }
      "wpa3" -> {
        check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
          "WPA3 saved connection requests require Android 11 or later."
        }
        require(password.length in 8..63) { "WPA3 passwords must be 8–63 characters." }
        builder.setWpa3Passphrase(password)
      }
      "enterprise" -> throw IllegalArgumentException("Enterprise Wi-Fi networks need credentials not supported here.")
      "unsupported" -> throw IllegalArgumentException("This Wi-Fi security type is not supported here.")
      else -> throw IllegalArgumentException("The selected Wi-Fi security type is invalid.")
    }
    val wifiManager = context.applicationContext.getSystemService(WifiManager::class.java)
      ?: throw IllegalStateException("Android Wi-Fi service is unavailable.")
    val status = wifiManager.addNetworkSuggestions(listOf(builder.build()))
    if (status == WifiManager.STATUS_NETWORK_SUGGESTIONS_ERROR_ADD_DUPLICATE) {
      return "This network is already suggested to Android. The system may connect when it selects that network."
    }
    check(status == WifiManager.STATUS_NETWORK_SUGGESTIONS_SUCCESS) {
      "Android rejected this Wi-Fi network request (status $status). Check Wi-Fi permissions and system approval."
    }
    return "Network request sent to Android. Approve any system prompt; Android decides when to connect. Loop Rental does not save the password."
  }

  private fun setCoinSlotState(state: String, detail: String) {
    coinSlotState = state
    coinSlotDetail = detail
    sendEvent("coinSlotStatus", mapOf("state" to state, "detail" to detail))
  }

  @SuppressLint("MissingPermission")
  private fun startCoinSlotScan(promise: expo.modules.kotlin.Promise) {
    val context = appContext.reactContext
    if (context == null) {
      promise.reject("E_NO_CONTEXT", "The Android application context is unavailable.", null)
      return
    }
    val manager = context.getSystemService(BluetoothManager::class.java)
      ?: run {
        setCoinSlotState("unavailable", "This device does not provide Bluetooth LE.")
        promise.reject("E_BLUETOOTH_UNAVAILABLE", "This device does not provide Bluetooth LE.", null)
        return
      }
    val adapter = manager.adapter
    if (adapter == null || !adapter.isEnabled) {
      setCoinSlotState("bluetoothOff", "Turn on Bluetooth to connect to the coin slot.")
      promise.reject("E_BLUETOOTH_OFF", "Bluetooth is turned off.", null)
      return
    }
    if (coinSlotState == "connected" || coinSlotState == "scanning" || coinSlotState == "connecting") {
      promise.resolve(true)
      return
    }
    val scanner = adapter.bluetoothLeScanner
    if (scanner == null) {
      setCoinSlotState("unavailable", "Bluetooth LE scanning is unavailable.")
      promise.reject("E_BLE_SCAN_UNAVAILABLE", "Bluetooth LE scanning is unavailable.", null)
      return
    }

    coinScanner = scanner
    val serviceUuid = java.util.UUID.fromString(COIN_SERVICE_UUID)
    val callback = object : ScanCallback() {
      override fun onScanResult(callbackType: Int, result: ScanResult) {
        stopCoinSlotScan()
        connectToCoinSlot(result.device)
      }

      override fun onScanFailed(errorCode: Int) {
        stopCoinSlotScan()
        setCoinSlotState("error", "Bluetooth scan failed with code $errorCode.")
      }
    }
    scanCallback = callback
    val filters = listOf(ScanFilter.Builder().setServiceUuid(android.os.ParcelUuid(serviceUuid)).build())
    val scanSettings = ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build()
    try {
      scanner.startScan(filters, scanSettings, callback)
      setCoinSlotState("scanning", "Searching for LoopCoinESP32.")
      val timeout = Runnable {
        stopCoinSlotScan()
        if (coinSlotState == "scanning") {
          setCoinSlotState("disconnected", "Coin slot not found. Check power and BLE range.")
        }
      }
      scanTimeout = timeout
      mainHandler.postDelayed(timeout, SCAN_TIMEOUT_MS)
      promise.resolve(true)
    } catch (error: SecurityException) {
      setCoinSlotState("permissionDenied", "Bluetooth permission is required to connect to the coin slot.")
      promise.reject("E_BLUETOOTH_PERMISSION", error.message, error)
    } catch (error: Exception) {
      setCoinSlotState("error", error.message ?: "Unable to start Bluetooth scanning.")
      promise.reject("E_BLUETOOTH_SCAN", error.message, error)
    }
  }

  @SuppressLint("MissingPermission")
  private fun stopCoinSlotScan() {
    scanTimeout?.let(mainHandler::removeCallbacks)
    scanTimeout = null
    val callback = scanCallback
    val scanner = coinScanner
    if (callback != null && scanner != null) {
      try {
        scanner.stopScan(callback)
      } catch (_: SecurityException) {
        setCoinSlotState("permissionDenied", "Bluetooth permission was removed.")
      }
    }
    scanCallback = null
    coinScanner = null
  }

  @SuppressLint("MissingPermission")
  private fun connectToCoinSlot(device: BluetoothDevice) {
    setCoinSlotState("connecting", "Connecting to ${device.name ?: "LoopCoinESP32"}.")
    try {
      bluetoothGatt?.close()
      bluetoothGatt = device.connectGatt(
        appContext.reactContext,
        false,
        coinGattCallback,
        BluetoothDevice.TRANSPORT_LE
      )
    } catch (error: SecurityException) {
      setCoinSlotState("permissionDenied", "Bluetooth permission was removed.")
    } catch (error: Exception) {
      setCoinSlotState("error", error.message ?: "Unable to connect to the coin slot.")
    }
  }

  private val coinGattCallback = object : BluetoothGattCallback() {
    @SuppressLint("MissingPermission")
    override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
      if (status != BluetoothGatt.GATT_SUCCESS) {
        setCoinSlotState("error", "Coin slot connection failed with code $status.")
        gatt.close()
        if (bluetoothGatt === gatt) bluetoothGatt = null
        return
      }
      when (newState) {
        BluetoothProfile.STATE_CONNECTED -> {
          bluetoothGatt = gatt
          setCoinSlotState("connecting", "Connected to coin slot; setting up notifications.")
          if (!gatt.requestMtu(128)) {
            gatt.discoverServices()
          }
        }
        BluetoothProfile.STATE_DISCONNECTED -> {
          batteryReportRunnable?.let(mainHandler::removeCallbacks)
          batteryReportRunnable = null
          gatt.close()
          if (bluetoothGatt === gatt) bluetoothGatt = null
          coinEventCharacteristic = null
          coinControlCharacteristic = null
          coinStatusCharacteristic = null
          acceptorArmed = null
          coinNegotiatedMtu = 23
          synchronized(coinControlWriteLock) {
            coinControlWriteInProgress = false
          }
          setCoinSlotState("disconnected", "Coin slot disconnected.")
        }
      }
    }

    override fun onMtuChanged(gatt: BluetoothGatt, mtu: Int, status: Int) {
      if (bluetoothGatt !== gatt) return
      coinNegotiatedMtu = if (status == BluetoothGatt.GATT_SUCCESS) mtu else 23
      gatt.discoverServices()
    }

    @SuppressLint("MissingPermission")
    override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
      if (status != BluetoothGatt.GATT_SUCCESS) {
        setCoinSlotState("error", "Unable to read the coin slot BLE service.")
        return
      }
      val service = gatt.getService(java.util.UUID.fromString(COIN_SERVICE_UUID))
      coinEventCharacteristic = service?.getCharacteristic(java.util.UUID.fromString(COIN_EVENT_UUID))
      coinControlCharacteristic = service?.getCharacteristic(java.util.UUID.fromString(COIN_CONTROL_UUID))
      coinStatusCharacteristic = service?.getCharacteristic(java.util.UUID.fromString(COIN_STATUS_UUID))
      if (service == null || coinEventCharacteristic == null || coinControlCharacteristic == null) {
        setCoinSlotState("error", "Connected device does not provide the Loop coin slot service.")
        return
      }
      if (!gatt.setCharacteristicNotification(coinEventCharacteristic, true)) {
        setCoinSlotState("error", "Unable to subscribe to coin notifications.")
        return
      }
      val descriptor = coinEventCharacteristic?.getDescriptor(java.util.UUID.fromString(CCCD_UUID))
      if (descriptor == null) {
        setCoinSlotState("error", "Coin notification descriptor is missing.")
        return
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        gatt.writeDescriptor(descriptor, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
      } else {
        @Suppress("DEPRECATION")
        descriptor.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
        @Suppress("DEPRECATION")
        gatt.writeDescriptor(descriptor)
      }
    }

    override fun onDescriptorWrite(
      gatt: BluetoothGatt,
      descriptor: BluetoothGattDescriptor,
      status: Int
    ) {
      if (status != BluetoothGatt.GATT_SUCCESS) {
        setCoinSlotState("error", "Unable to enable coin slot notifications.")
        return
      }
      if (descriptor.characteristic.uuid == java.util.UUID.fromString(COIN_EVENT_UUID)) {
        val statusCharacteristic = coinStatusCharacteristic
        if (statusCharacteristic == null || !gatt.setCharacteristicNotification(statusCharacteristic, true)) {
          setCoinSlotState("error", "Unable to subscribe to the acceptor status.")
          return
        }
        val statusDescriptor = statusCharacteristic.getDescriptor(java.util.UUID.fromString(CCCD_UUID))
        if (statusDescriptor == null) {
          setCoinSlotState("error", "Acceptor status notification descriptor is missing.")
          return
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          gatt.writeDescriptor(statusDescriptor, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE)
        } else {
          @Suppress("DEPRECATION")
          statusDescriptor.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
          @Suppress("DEPRECATION")
          gatt.writeDescriptor(statusDescriptor)
        }
        startBatteryReporting(gatt)
      } else if (descriptor.characteristic.uuid == java.util.UUID.fromString(COIN_STATUS_UUID)) {
        val characteristic = coinStatusCharacteristic
        if (characteristic == null || !gatt.readCharacteristic(characteristic)) {
          setCoinSlotState("error", "Unable to read the acceptor armed state.")
        }
      }
    }

    @SuppressLint("MissingPermission")
    override fun onCharacteristicChanged(gatt: BluetoothGatt, characteristic: BluetoothGattCharacteristic) {
      val value = characteristic.value ?: return
      when (characteristic.uuid.toString()) {
        COIN_EVENT_UUID -> parseCoinEvent(value)
        COIN_STATUS_UUID -> parseAcceptorStatus(value)
      }
    }

    override fun onCharacteristicChanged(
      gatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      value: ByteArray
    ) {
      when (characteristic.uuid.toString()) {
        COIN_EVENT_UUID -> parseCoinEvent(value)
        COIN_STATUS_UUID -> parseAcceptorStatus(value)
      }
    }

    @Deprecated("Deprecated in Android API")
    override fun onCharacteristicRead(
      gatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      status: Int
    ) {
      if (characteristic.uuid.toString() != COIN_STATUS_UUID) return
      if (status == BluetoothGatt.GATT_SUCCESS) {
        parseAcceptorStatus(characteristic.value ?: return)
      } else {
        setCoinSlotState("error", "Unable to read acceptor status (GATT $status).")
      }
    }

    override fun onCharacteristicRead(
      gatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      value: ByteArray,
      status: Int
    ) {
      if (characteristic.uuid.toString() != COIN_STATUS_UUID) return
      if (status == BluetoothGatt.GATT_SUCCESS) {
        parseAcceptorStatus(value)
      } else {
        setCoinSlotState("error", "Unable to read acceptor status (GATT $status).")
      }
    }

    override fun onCharacteristicWrite(
      gatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      status: Int
    ) {
      if (characteristic.uuid.toString() != COIN_CONTROL_UUID) return
      synchronized(coinControlWriteLock) {
        coinControlWriteInProgress = false
      }
      if (status != BluetoothGatt.GATT_SUCCESS) {
        val pending = pendingArmCommand
        pendingArmCommand = null
        requestedArmedState = null
        armCommandTimeout?.let(mainHandler::removeCallbacks)
        armCommandTimeout = null
        pending?.reject("E_COIN_COMMAND_WRITE", "ESP32 rejected the coin acceptor command (GATT $status).", null)
        setCoinSlotState("error", "ESP32 rejected the coin acceptor command (GATT $status).")
      }
    }
  }

  private fun startBatteryReporting(gatt: BluetoothGatt) {
    batteryReportRunnable?.let(mainHandler::removeCallbacks)
    val runnable = object : Runnable {
      override fun run() {
        if (bluetoothGatt !== gatt) return
        val characteristic = coinControlCharacteristic
        if (characteristic != null && pendingArmCommand == null) {
          try {
            val context = appContext.reactContext
            val batteryManager = context?.getSystemService(BatteryManager::class.java)
            val percent = batteryManager?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
            if (percent in 0..100) {
              sendBatteryReport(characteristic, percent)
            } else {
              setCoinSlotState(
                "connected",
                "Connected, but Android battery level is unavailable; smart charging is disabled."
              )
            }
          } catch (error: Exception) {
            setCoinSlotState(
              "error",
              "Unable to report phone battery level to the ESP32: ${error.message ?: "unknown error"}"
            )
          }
        }
        if (bluetoothGatt === gatt) {
          mainHandler.postDelayed(this, BATTERY_REPORT_INTERVAL_MS)
        }
      }
    }
    batteryReportRunnable = runnable
    mainHandler.postDelayed(runnable, 1_000L)
  }

  private fun sendCurrentBatteryReport() {
    val characteristic = coinControlCharacteristic ?: return
    val context = appContext.reactContext ?: return
    val batteryManager = context.getSystemService(BatteryManager::class.java) ?: return
    val percent = batteryManager.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
    if (percent in 0..100) sendBatteryReport(characteristic, percent)
  }

  private fun sendBatteryReport(characteristic: BluetoothGattCharacteristic, percent: Int) {
    val startPercent = chargeStartPercent
    val stopPercent = chargeStopPercent
    val jsonCommand =
      """{"op":"battery","percent":$percent,"startPercent":$startPercent,"stopPercent":$stopPercent}"""
    val jsonBytes = jsonCommand.toByteArray(Charsets.UTF_8)
    val command = if (jsonBytes.size <= coinNegotiatedMtu - 3) {
      jsonBytes
    } else {
      "B,$percent,$startPercent,$stopPercent".toByteArray(Charsets.UTF_8)
    }
    tryWriteCoinControl(characteristic, command)
  }

  private fun tryWriteCoinControl(
    characteristic: BluetoothGattCharacteristic,
    value: ByteArray
  ): Boolean = synchronized(coinControlWriteLock) {
    if (coinControlWriteInProgress) return@synchronized false
    coinControlWriteInProgress = true
    try {
      writeGattCharacteristic(characteristic, value)
      true
    } catch (error: Exception) {
      coinControlWriteInProgress = false
      throw error
    }
  }

  private fun getPreparedAppUpdate(): Map<String, Any> {
    val context = appContext.reactContext
      ?: throw IllegalStateException("The Android application context is unavailable.")
    val pendingFile = pendingUpdateFile(context)
    if (!pendingFile.exists()) return noPreparedUpdate("No verified update is waiting to be installed.")
    val update = verifyDownloadedUpdate(context, pendingFile)
      ?: return noPreparedUpdate("The kiosk app is already up to date.")
    return readyUpdate(update.versionName, update.versionCode)
  }

  private fun prepareAppUpdate(sharedUrl: String): Map<String, Any> {
    val context = appContext.reactContext
      ?: throw IllegalStateException("The Android application context is unavailable.")
    val pendingFile = pendingUpdateFile(context)
    val cachedUpdate = if (pendingFile.exists()) verifyDownloadedUpdate(context, pendingFile) else null
    val update = cachedUpdate ?: downloadAndVerifyUpdate(context, sharedUrl, pendingFile)
      ?: return noPreparedUpdate("The kiosk app is already up to date.")
    return readyUpdate(update.versionName, update.versionCode)
  }

  private fun noPreparedUpdate(message: String): Map<String, Any> = mapOf(
    "available" to false,
    "version" to "",
    "versionCode" to 0L,
    "message" to message
  )

  private fun readyUpdate(versionName: String, versionCode: Long): Map<String, Any> = mapOf(
    "available" to true,
    "version" to versionName,
    "versionCode" to versionCode,
    "message" to "Verified update version $versionName is ready."
  )

  private fun openPreparedAppUpdate(): String {
    val context = appContext.reactContext
      ?: throw IllegalStateException("The Android application context is unavailable.")
    val pendingFile = pendingUpdateFile(context)
    check(pendingFile.exists()) { "There is no verified update ready to open." }
    val update = verifyDownloadedUpdate(context, pendingFile)
      ?: throw IllegalStateException("The prepared APK is not newer than the installed version.")
    launchAndroidInstaller(context, update.apkFile)
    return "Version ${update.versionName} is verified. Android's installer will ask you to confirm the update."
  }

  private data class VerifiedUpdate(
    val apkFile: File,
    val versionName: String,
    val versionCode: Long
  )

  private fun pendingUpdateFile(context: Context): File {
    val directory = File(context.cacheDir, "update-apks")
    check(directory.isDirectory || directory.mkdirs()) {
      "Unable to prepare temporary storage for the APK update."
    }
    return File(directory, "loop-rental-pending-update.apk")
  }

  private fun downloadAndVerifyUpdate(
    context: Context,
    sharedUrl: String,
    destination: File? = null
  ): VerifiedUpdate? {
    val sharedUri = Uri.parse(sharedUrl.trim())
    require(sharedUri.scheme == "https" && sharedUri.host == "drive.google.com") {
      "Enter a public Google Drive file link that starts with https://drive.google.com/."
    }
    val fileId = sharedUri.getQueryParameter("id")
      ?: Regex("/file/d/([^/]+)").find(sharedUri.path.orEmpty())?.groupValues?.get(1)
      ?: throw IllegalArgumentException("The Google Drive link does not contain a file ID.")
    require(fileId.matches(Regex("[A-Za-z0-9_-]{10,}"))) {
      "The Google Drive file ID is invalid."
    }

    val apkFile = destination ?: File(
      File(context.cacheDir, "update-apks"),
      "loop-rental-update.apk"
    )
    val destinationDirectory = apkFile.parentFile
      ?: throw IllegalStateException("Unable to determine temporary update storage.")
    check(destinationDirectory.isDirectory || destinationDirectory.mkdirs()) {
      "Unable to prepare temporary storage for the APK update."
    }
    if (apkFile.exists()) check(apkFile.delete()) { "Unable to replace the previous downloaded update." }
    downloadGoogleDriveApk(fileId, apkFile)
    return verifyDownloadedUpdate(context, apkFile)
  }

  private fun verifyDownloadedUpdate(context: Context, apkFile: File): VerifiedUpdate? {
    val archiveFlags = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      PackageManager.GET_SIGNING_CERTIFICATES
    } else {
      @Suppress("DEPRECATION")
      PackageManager.GET_SIGNATURES
    }
    val archiveInfo = context.packageManager.getPackageArchiveInfo(apkFile.absolutePath, archiveFlags)
      ?: throw IllegalArgumentException("The Google Drive file is not a valid Android APK.")
    require(archiveInfo.packageName == context.packageName) {
      "This APK belongs to a different app and cannot update Loop Rental."
    }
    val installedInfo = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      context.packageManager.getPackageInfo(
        context.packageName,
        PackageManager.PackageInfoFlags.of(archiveFlags.toLong())
      )
    } else {
      @Suppress("DEPRECATION")
      context.packageManager.getPackageInfo(context.packageName, archiveFlags)
    }
    val installedVersion = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      installedInfo.longVersionCode
    } else {
      @Suppress("DEPRECATION")
      installedInfo.versionCode.toLong()
    }
    val archiveVersion = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      archiveInfo.longVersionCode
    } else {
      @Suppress("DEPRECATION")
      archiveInfo.versionCode.toLong()
    }
    require(signerDigests(archiveInfo) == signerDigests(installedInfo)) {
      "The APK signing certificate does not match the installed app. Update blocked."
    }
    if (archiveVersion <= installedVersion) {
      check(apkFile.delete()) { "Unable to clean up the already-installed APK download." }
      return null
    }

    return VerifiedUpdate(
      apkFile = apkFile,
      versionName = archiveInfo.versionName ?: archiveVersion.toString(),
      versionCode = archiveVersion
    )
  }

  private fun launchAndroidInstaller(context: Context, apkFile: File) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !context.packageManager.canRequestPackageInstalls()) {
      val settingsIntent = Intent(
        Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
        Uri.parse("package:${context.packageName}")
      ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(settingsIntent)
      throw IllegalStateException("Allow installs from Loop Rental in Android settings, return here, then tap Download and install update again.")
    }

    val contentUri = FileProvider.getUriForFile(
      context,
      "${context.packageName}.updateprovider",
      apkFile
    )
    val installIntent = Intent(Intent.ACTION_VIEW)
      .setDataAndType(contentUri, "application/vnd.android.package-archive")
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_GRANT_READ_URI_PERMISSION)
    context.startActivity(installIntent)
  }

  private fun downloadGoogleDriveApk(fileId: String, destination: File) {
    val downloadUrl = Uri.parse("https://drive.google.com/uc")
      .buildUpon()
      .appendQueryParameter("export", "download")
      .appendQueryParameter("id", fileId)
      .build()
    var connection = URL(downloadUrl.toString()).openConnection() as HttpURLConnection
    connection.connectTimeout = 20_000
    connection.readTimeout = 30_000
    connection.instanceFollowRedirects = true
    connection.setRequestProperty("User-Agent", "LoopRentalKiosk-Android")
    try {
      val contentType = connection.contentType.orEmpty()
      if (contentType.contains("text/html", ignoreCase = true)) {
        val html = connection.inputStream.bufferedReader().use { it.readText() }
        val confirmation = Regex("""(?:confirm=|name="confirm"\s+value=")([A-Za-z0-9_-]+)""")
          .find(html)?.groupValues?.get(1)
          ?: throw IllegalArgumentException("Google Drive did not return the APK. Set access to “Anyone with the link” and use its file-sharing URL.")
        val formAction = Regex("""<form[^>]*action="([^"]+)"""")
          .find(html)?.groupValues?.get(1)
        val formUuid = Regex("""name="uuid"\s+value="([A-Za-z0-9_-]+)"""")
          .find(html)?.groupValues?.get(1)
        val cookies = connection.headerFields
          .filterKeys { it.equals("Set-Cookie", ignoreCase = true) }
          .values.flatten().joinToString("; ") { it.substringBefore(';') }
        connection.disconnect()
        val confirmationBase = formAction?.let { action ->
          Uri.parse(action).also { actionUri ->
            require(
              actionUri.scheme == "https" &&
                actionUri.host in setOf("drive.google.com", "drive.usercontent.google.com")
            ) {
              "Google Drive returned an unsupported APK download confirmation URL."
            }
          }
        } ?: downloadUrl
        val confirmedUrl = confirmationBase.buildUpon()
          .appendQueryParameter("id", fileId)
          .appendQueryParameter("export", "download")
          .appendQueryParameter("confirm", confirmation)
          .apply {
            if (formUuid != null) appendQueryParameter("uuid", formUuid)
          }
          .build()
        connection = URL(confirmedUrl.toString()).openConnection() as HttpURLConnection
        connection.connectTimeout = 20_000
        connection.readTimeout = 30_000
        connection.instanceFollowRedirects = true
        connection.setRequestProperty("User-Agent", "LoopRentalKiosk-Android")
        if (cookies.isNotEmpty()) connection.setRequestProperty("Cookie", cookies)
      }
      check(connection.responseCode in 200..299) {
        "Google Drive download failed with HTTP ${connection.responseCode}."
      }
      check(!connection.contentType.orEmpty().contains("text/html", ignoreCase = true)) {
        "Google Drive returned a web page instead of the APK. Check that the file is public and the link is correct."
      }
      val declaredLength = connection.contentLengthLong
      require(declaredLength <= MAX_UPDATE_APK_BYTES) { "The APK is larger than the 250 MB update limit." }
      connection.inputStream.use { input ->
        FileOutputStream(destination).use { output ->
          val buffer = ByteArray(32 * 1024)
          var totalBytes = 0L
          while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            totalBytes += count
            require(totalBytes <= MAX_UPDATE_APK_BYTES) { "The APK is larger than the 250 MB update limit." }
            output.write(buffer, 0, count)
          }
          check(totalBytes > 0) { "Google Drive returned an empty APK." }
        }
      }
    } finally {
      connection.disconnect()
    }
  }

  private fun signerDigests(packageInfo: PackageInfo): Set<String> {
    val signatures = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      packageInfo.signingInfo?.apkContentsSigners
    } else {
      @Suppress("DEPRECATION")
      packageInfo.signatures
    } ?: throw IllegalArgumentException("Unable to verify the APK signing certificate.")
    return signatures.map { signature ->
      MessageDigest.getInstance("SHA-256")
        .digest(signature.toByteArray())
        .joinToString("") { byte -> "%02x".format(byte) }
    }.toSet()
  }

  private fun parseAcceptorStatus(bytes: ByteArray) {
    val status = bytes.toString(Charsets.UTF_8).trim()
    when (status) {
      "ARMED" -> updateAcceptorArmed(true)
      "DISARMED" -> updateAcceptorArmed(false)
      else -> setCoinSlotState("error", "ESP32 returned an unknown acceptor status: $status")
    }
  }

  private fun updateAcceptorArmed(armed: Boolean) {
    acceptorArmed = armed
    val pending = pendingArmCommand
    if (pending != null && requestedArmedState == armed) {
      pendingArmCommand = null
      requestedArmedState = null
      armCommandTimeout?.let(mainHandler::removeCallbacks)
      armCommandTimeout = null
      pending.resolve(true)
    }
    setCoinSlotState(
      "connected",
      if (armed) "Coin slot connected; acceptor is ARMED."
      else "Coin slot connected; acceptor is DISARMED."
    )
  }

  private fun parseCoinEvent(bytes: ByteArray) {
    val payload = bytes.toString(Charsets.UTF_8).trim()
    val fields = payload.split(',')
    if (fields.size != 4 || fields[0] != "C") {
      setCoinSlotState("error", "Received an invalid coin event from the coin slot.")
      return
    }
    val pulses = fields[1].toIntOrNull()
    val valuePhp = fields[2].toIntOrNull()
    val accepted = fields[3] == "1"
    if (pulses == null || valuePhp == null || pulses <= 0 || valuePhp < 0 || (accepted && valuePhp == 0)) {
      setCoinSlotState("error", "Received an invalid coin event from the coin slot.")
      return
    }
    synchronized(pendingCoinEvents) {
      pendingCoinEvents.add(
        mapOf(
          "pulses" to pulses,
          "valuePhp" to valuePhp,
          "accepted" to accepted,
          "raw" to payload,
          "receivedAtMs" to System.currentTimeMillis()
        )
      )
    }
  }

  @SuppressLint("MissingPermission")
  private fun writeGattCharacteristic(characteristic: BluetoothGattCharacteristic, value: ByteArray) {
    val gatt = bluetoothGatt ?: throw IllegalStateException("The coin slot is not connected.")
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val result = gatt.writeCharacteristic(
        characteristic,
        value,
        BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
      )
      check(result == BluetoothGatt.GATT_SUCCESS) { "Unable to send the coin acceptor command." }
    } else {
      @Suppress("DEPRECATION")
      characteristic.value = value
      @Suppress("DEPRECATION")
      characteristic.writeType = BluetoothGattCharacteristic.WRITE_TYPE_DEFAULT
      @Suppress("DEPRECATION")
      check(gatt.writeCharacteristic(characteristic)) { "Unable to send the coin acceptor command." }
    }
  }
}

private fun derivePasswordHash(password: String, salt: ByteArray): ByteArray {
  val specification = PBEKeySpec(password.toCharArray(), salt, PASSWORD_ITERATIONS, PASSWORD_HASH_SIZE * 8)
  return try {
    SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
      .generateSecret(specification)
      .encoded
  } finally {
    specification.clearPassword()
  }
}

private fun directorySize(directory: File): Long =
  directory.walkTopDown().filter(File::isFile).sumOf(File::length)

private fun encryptCredential(
  payload: ByteArray,
  keyAlias: String = OWNER_KEY_ALIAS
): ByteArray {
  val cipher = Cipher.getInstance("AES/GCM/NoPadding")
  cipher.init(Cipher.ENCRYPT_MODE, getOrCreateOwnerKey(keyAlias))
  val encrypted = cipher.doFinal(payload)
  return ByteBuffer.allocate(cipher.iv.size + encrypted.size)
    .put(cipher.iv)
    .put(encrypted)
    .array()
}

private fun decryptCredential(
  encryptedCredential: ByteArray,
  keyAlias: String = OWNER_KEY_ALIAS
): ByteArray {
  val ivSize = 12
  check(encryptedCredential.size > ivSize) { "The saved owner credential is invalid." }
  val iv = encryptedCredential.copyOfRange(0, ivSize)
  val ciphertext = encryptedCredential.copyOfRange(ivSize, encryptedCredential.size)
  val cipher = Cipher.getInstance("AES/GCM/NoPadding")
  cipher.init(Cipher.DECRYPT_MODE, getOrCreateOwnerKey(keyAlias), GCMParameterSpec(128, iv))
  return cipher.doFinal(ciphertext)
}

private fun getOrCreateOwnerKey(keyAlias: String = OWNER_KEY_ALIAS): SecretKey {
  val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
  (keyStore.getKey(keyAlias, null) as? SecretKey)?.let { return it }

  val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
  generator.init(
    KeyGenParameterSpec.Builder(
      keyAlias,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setRandomizedEncryptionRequired(true)
      .build()
  )
  return generator.generateKey()
}

private fun encodeIcon(drawable: android.graphics.drawable.Drawable): String {
  val bitmap = Bitmap.createBitmap(APP_ICON_SIZE, APP_ICON_SIZE, Bitmap.Config.ARGB_8888)
  val canvas = Canvas(bitmap)
  drawable.setBounds(0, 0, APP_ICON_SIZE, APP_ICON_SIZE)
  drawable.draw(canvas)
  val output = ByteArrayOutputStream()
  check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)) {
    "Unable to encode an installed app icon."
  }
  bitmap.recycle()
  return Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
}
