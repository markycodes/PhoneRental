package expo.modules.installedapps

import android.app.Activity
import android.app.ActivityManager
import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.view.View

internal class KioskManager(private val context: Context) {
  private val policyManager = context.getSystemService(DevicePolicyManager::class.java)
    ?: throw IllegalStateException("Android device policy is unavailable.")
  private val admin = ComponentName(context, KioskDeviceAdminReceiver::class.java)
  private val preferences = context.getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)

  fun requireDeviceOwner() {
    // Provision a dedicated, factory-reset device before adding accounts:
    // adb shell dpm set-device-owner com.anonymous.loopphonerentalkiosk/expo.modules.installedapps.KioskDeviceAdminReceiver
    check(policyManager.isDeviceOwnerApp(context.packageName)) {
      "This control requires Loop Rental to be provisioned as device owner. Provision before adding accounts; Android rejects Device Owner setup on an already provisioned device."
    }
  }

  fun controls(): Map<String, Boolean> = mapOf(
    "defaultLauncher" to preferences.getBoolean(KEY_DEFAULT_LAUNCHER, false),
    "kioskMode" to preferences.getBoolean(KEY_KIOSK_MODE, false),
    "autoStartOnBoot" to preferences.getBoolean(KEY_AUTO_START, false),
    "hideStatusBar" to preferences.getBoolean(KEY_HIDE_STATUS_BAR, false),
    "hideNavigationBar" to preferences.getBoolean(KEY_HIDE_NAVIGATION_BAR, false),
    "disableKeyguard" to preferences.getBoolean(KEY_DISABLE_KEYGUARD, false),
    "settingsAppHidden" to preferences.getBoolean(KEY_SETTINGS_HIDDEN, false),
    "cameraDisabled" to preferences.getBoolean(KEY_CAMERA_DISABLED, false),
    "screenCaptureDisabled" to preferences.getBoolean(KEY_SCREEN_CAPTURE_DISABLED, false)
  )

  fun setDefaultLauncher(enabled: Boolean) {
    requireDeviceOwner()
    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
      ?: throw IllegalStateException("The Loop Rental launcher activity is unavailable.")
    val homeComponent = launchIntent.component
      ?: throw IllegalStateException("The Loop Rental launcher component could not be resolved.")
    val homeFilter = IntentFilter(Intent.ACTION_MAIN).apply {
      addCategory(Intent.CATEGORY_HOME)
      addCategory(Intent.CATEGORY_DEFAULT)
    }
    if (enabled) {
      policyManager.addPersistentPreferredActivity(admin, homeFilter, homeComponent)
    } else {
      policyManager.clearPackagePersistentPreferredActivities(admin, context.packageName)
    }
    preferences.edit().putBoolean(KEY_DEFAULT_LAUNCHER, enabled).apply()
  }

  fun setKioskMode(activity: Activity, enabled: Boolean, packageNames: List<String>) {
    requireDeviceOwner()
    val allowlist = (packageNames + context.packageName).distinct()
    allowlist.forEach { packageName ->
      context.packageManager.getApplicationInfo(packageName, 0)
    }
    policyManager.setLockTaskPackages(admin, allowlist.toTypedArray())
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      policyManager.setLockTaskFeatures(admin, DevicePolicyManager.LOCK_TASK_FEATURE_NONE)
    }
    if (enabled) {
      val activityManager = context.getSystemService(ActivityManager::class.java)
        ?: throw IllegalStateException("Android activity management is unavailable.")
      if (activityManager.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_LOCKED) {
        activity.startLockTask()
      }
    } else {
      stopLockTaskIfActive(activity)
    }
    preferences.edit().putBoolean(KEY_KIOSK_MODE, enabled).apply()
  }

  fun setAutoStartOnBoot(enabled: Boolean) {
    requireDeviceOwner()
    preferences.edit().putBoolean(KEY_AUTO_START, enabled).apply()
  }

  fun setSystemUiPolicy(
    activity: Activity,
    hideStatusBar: Boolean,
    hideNavigationBar: Boolean,
    disableKeyguard: Boolean
  ) {
    requireDeviceOwner()
    policyManager.setStatusBarDisabled(admin, hideStatusBar)
    val keyguardApplied = policyManager.setKeyguardDisabled(admin, disableKeyguard)
    check(keyguardApplied || !disableKeyguard) {
      "Android did not allow disabling the keyguard on this device."
    }
    applyImmersiveUi(activity, hideStatusBar, hideNavigationBar)
    preferences.edit()
      .putBoolean(KEY_HIDE_STATUS_BAR, hideStatusBar)
      .putBoolean(KEY_HIDE_NAVIGATION_BAR, hideNavigationBar)
      .putBoolean(KEY_DISABLE_KEYGUARD, disableKeyguard)
      .apply()
  }

  fun restoreImmersiveUi(activity: Activity) {
    applyImmersiveUi(
      activity,
      preferences.getBoolean(KEY_HIDE_STATUS_BAR, false),
      preferences.getBoolean(KEY_HIDE_NAVIGATION_BAR, false)
    )
  }

  private fun applyImmersiveUi(activity: Activity, hideStatusBar: Boolean, hideNavigationBar: Boolean) {
    activity.window.decorView.systemUiVisibility = if (hideStatusBar || hideNavigationBar) {
      var flags = View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
        View.SYSTEM_UI_FLAG_LAYOUT_STABLE or
        View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
      if (hideStatusBar) flags = flags or View.SYSTEM_UI_FLAG_FULLSCREEN
      if (hideNavigationBar) {
        flags = flags or View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
      }
      flags
    } else {
      View.SYSTEM_UI_FLAG_VISIBLE
    }
  }

  fun setSettingsAppHidden(hidden: Boolean) {
    requireDeviceOwner()
    if (policyManager.isApplicationHidden(admin, SETTINGS_PACKAGE) != hidden) {
      val changed = policyManager.setApplicationHidden(admin, SETTINGS_PACKAGE, hidden)
      check(changed) {
        if (hidden) "Android could not hide the Settings app." else "Android could not restore the Settings app."
      }
    }
    preferences.edit().putBoolean(KEY_SETTINGS_HIDDEN, hidden).apply()
  }

  fun setCameraDisabled(disabled: Boolean) {
    requireDeviceOwner()
    policyManager.setCameraDisabled(admin, disabled)
    preferences.edit().putBoolean(KEY_CAMERA_DISABLED, disabled).apply()
  }

  fun setScreenCaptureDisabled(disabled: Boolean) {
    requireDeviceOwner()
    policyManager.setScreenCaptureDisabled(admin, disabled)
    preferences.edit().putBoolean(KEY_SCREEN_CAPTURE_DISABLED, disabled).apply()
  }

  fun exitKiosk(activity: Activity) {
    requireDeviceOwner()
    setDefaultLauncher(false)
    setAutoStartOnBoot(false)
    setSystemUiPolicy(activity, false, false, false)
    setSettingsAppHidden(false)
    setCameraDisabled(false)
    setScreenCaptureDisabled(false)
    stopLockTaskIfActive(activity)
    policyManager.setLockTaskPackages(admin, arrayOf(context.packageName))
    preferences.edit().putBoolean(KEY_KIOSK_MODE, false).apply()
  }

  private fun stopLockTaskIfActive(activity: Activity) {
    val activityManager = context.getSystemService(ActivityManager::class.java)
      ?: throw IllegalStateException("Android activity management is unavailable.")
    if (activityManager.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE) {
      activity.stopLockTask()
    }
  }

  companion object {
    const val PREFERENCES_NAME = "loop_kiosk_device_controls"
    const val KEY_AUTO_START = "auto_start_on_boot"
    private const val KEY_DEFAULT_LAUNCHER = "default_launcher"
    private const val KEY_KIOSK_MODE = "kiosk_mode"
    private const val KEY_HIDE_STATUS_BAR = "hide_status_bar"
    private const val KEY_HIDE_NAVIGATION_BAR = "hide_navigation_bar"
    private const val KEY_DISABLE_KEYGUARD = "disable_keyguard"
    private const val KEY_SETTINGS_HIDDEN = "settings_app_hidden"
    private const val KEY_CAMERA_DISABLED = "camera_disabled"
    private const val KEY_SCREEN_CAPTURE_DISABLED = "screen_capture_disabled"
    private const val SETTINGS_PACKAGE = "com.android.settings"
  }
}
