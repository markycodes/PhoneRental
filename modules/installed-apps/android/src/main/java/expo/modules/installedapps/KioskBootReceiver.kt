package expo.modules.installedapps

import android.content.BroadcastReceiver
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.util.Log

class KioskBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
    val preferences = context.getSharedPreferences(KioskManager.PREFERENCES_NAME, Context.MODE_PRIVATE)
    if (!preferences.getBoolean(KioskManager.KEY_AUTO_START, false)) return

    val launchIntent = context.packageManager.getLaunchIntentForPackage(context.packageName)
    if (launchIntent == null) {
      Log.e(TAG, "Auto-start is enabled, but the kiosk launcher activity could not be resolved.")
      return
    }
    launchIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_RESET_TASK_IF_NEEDED)
    try {
      context.startActivity(launchIntent)
    } catch (error: SecurityException) {
      Log.e(TAG, "Android blocked kiosk auto-start. Set Loop Rental as the persistent HOME app.", error)
    } catch (error: ActivityNotFoundException) {
      Log.e(TAG, "The kiosk application is no longer installed.", error)
    }
  }

  companion object {
    private const val TAG = "LoopKioskBoot"
  }
}
