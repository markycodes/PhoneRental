package expo.modules.installedapps

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.PixelFormat
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import kotlin.math.ceil

internal class RentalTimerOverlayService : Service() {
  private val handler = Handler(Looper.getMainLooper())
  private var windowManager: WindowManager? = null
  private var overlay: View? = null
  private var overlayTime: TextView? = null
  private var deadlineMs: Long = 0
  private var lastNotificationUpdateMs: Long = 0

  private val ticker = object : Runnable {
    override fun run() {
      val remainingMs = deadlineMs - System.currentTimeMillis()
      if (remainingMs <= 0) {
        finishRental()
        return
      }
      overlayTime?.text = formatRemaining(remainingMs)
      if (System.currentTimeMillis() - lastNotificationUpdateMs >= NOTIFICATION_UPDATE_INTERVAL_MS) {
        updateNotification(formatRemaining(remainingMs))
        lastNotificationUpdateMs = System.currentTimeMillis()
      }
      handler.postDelayed(this, TICK_INTERVAL_MS)
    }
  }

  override fun onCreate() {
    super.onCreate()
    createNotificationChannel()
    windowManager = getSystemService(WindowManager::class.java)
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      stopRental()
      return START_NOT_STICKY
    }
    val requestedDeadline = intent?.getLongExtra(EXTRA_DEADLINE_MS, 0L) ?: 0L
    if (requestedDeadline > 0L) {
      deadlineMs = requestedDeadline
      getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
        .edit()
        .putLong(KEY_DEADLINE_MS, requestedDeadline)
        .apply()
    } else if (deadlineMs <= 0L) {
      deadlineMs = getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
        .getLong(KEY_DEADLINE_MS, 0L)
    }

    val remainingMs = deadlineMs - System.currentTimeMillis()
    startForeground(NOTIFICATION_ID, buildNotification(formatRemaining(remainingMs)))
    if (remainingMs <= 0L) {
      finishRental()
      return START_NOT_STICKY
    }

    if (Settings.canDrawOverlays(this)) {
      showOverlay()
    } else {
      Log.w(TAG, "Rental timer is running without a floating overlay because overlay access is disabled.")
    }
    handler.removeCallbacks(ticker)
    handler.post(ticker)
    return START_STICKY
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onDestroy() {
    handler.removeCallbacks(ticker)
    removeOverlay()
    super.onDestroy()
  }

  private fun showOverlay() {
    if (overlay != null || windowManager == null) return
    val density = resources.displayMetrics.density
    val timer = TextView(this).apply {
      text = formatRemaining(deadlineMs - System.currentTimeMillis())
      setTextColor(Color.WHITE)
      textSize = 17f
      setTypeface(typeface, android.graphics.Typeface.BOLD)
      gravity = Gravity.CENTER
      setPadding(dp(15, density), dp(10, density), dp(15, density), dp(10, density))
      contentDescription = "Rental time remaining"
    }
    overlayTime = timer
    val container = LinearLayout(this).apply {
      orientation = LinearLayout.HORIZONTAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.rgb(38, 55, 45))
      elevation = dp(8, density).toFloat()
      addView(
        timer,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.WRAP_CONTENT,
          LinearLayout.LayoutParams.WRAP_CONTENT
        )
      )
      setOnTouchListener(OverlayDragListener())
    }
    val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
    } else {
      @Suppress("DEPRECATION")
      WindowManager.LayoutParams.TYPE_PHONE
    }
    val params = WindowManager.LayoutParams(
      WindowManager.LayoutParams.WRAP_CONTENT,
      WindowManager.LayoutParams.WRAP_CONTENT,
      overlayType,
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
      PixelFormat.TRANSLUCENT
    ).apply {
      gravity = Gravity.TOP or Gravity.END
      x = dp(12, density)
      y = dp(72, density)
    }
    try {
      windowManager?.addView(container, params)
      overlay = container
    } catch (error: WindowManager.BadTokenException) {
      Log.e(TAG, "Android rejected the rental timer overlay window.", error)
    } catch (error: SecurityException) {
      Log.e(TAG, "Overlay access was revoked while displaying the rental timer.", error)
    }
  }

  private fun removeOverlay() {
    val currentOverlay = overlay ?: return
    try {
      windowManager?.removeView(currentOverlay)
    } catch (error: IllegalArgumentException) {
      Log.w(TAG, "The rental timer overlay was already removed.", error)
    }
    overlay = null
    overlayTime = null
  }

  private fun finishRental() {
    handler.removeCallbacks(ticker)
    overlayTime?.text = "00:00"
    val preferences = getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
    preferences.edit().remove(KEY_DEADLINE_MS).apply()
    try {
      val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
      if (launchIntent == null) {
        Log.e(TAG, "Rental expired, but the kiosk launcher activity could not be resolved.")
      } else {
        launchIntent.addFlags(
          Intent.FLAG_ACTIVITY_NEW_TASK or
            Intent.FLAG_ACTIVITY_CLEAR_TOP or
            Intent.FLAG_ACTIVITY_SINGLE_TOP
        )
        startActivity(launchIntent)
      }
    } catch (error: SecurityException) {
      Log.e(TAG, "Android blocked opening the kiosk after the rental expired.", error)
    }
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun stopRental() {
    handler.removeCallbacks(ticker)
    getSharedPreferences(PREFERENCES_NAME, Context.MODE_PRIVATE)
      .edit()
      .remove(KEY_DEADLINE_MS)
      .apply()
    stopForeground(STOP_FOREGROUND_REMOVE)
    stopSelf()
  }

  private fun buildNotification(timeRemaining: String): Notification {
    val launchIntent = packageManager.getLaunchIntentForPackage(packageName)
    val contentIntent = launchIntent?.let {
      PendingIntent.getActivity(
        this,
        0,
        it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }
    return NotificationCompat.Builder(this, NOTIFICATION_CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_lock_idle_alarm)
      .setContentTitle("Phone rental active")
      .setContentText("$timeRemaining remaining · returns to the kiosk at timeout")
      .setContentIntent(contentIntent)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .build()
  }

  private fun updateNotification(timeRemaining: String) {
    val manager = getSystemService(NotificationManager::class.java) ?: return
    manager.notify(NOTIFICATION_ID, buildNotification(timeRemaining))
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val channel = NotificationChannel(
      NOTIFICATION_CHANNEL_ID,
      "Rental timer",
      NotificationManager.IMPORTANCE_LOW
    ).apply {
      description = "Shows the active phone rental timer."
      setShowBadge(false)
    }
    getSystemService(NotificationManager::class.java)?.createNotificationChannel(channel)
  }

  private fun formatRemaining(remainingMs: Long): String {
    val totalSeconds = ceil(remainingMs.coerceAtLeast(0L) / 1000.0).toLong()
    val hours = totalSeconds / 3600
    val minutes = (totalSeconds % 3600) / 60
    val seconds = totalSeconds % 60
    return if (hours > 0) {
      String.format(java.util.Locale.ROOT, "%02d:%02d:%02d", hours, minutes, seconds)
    } else {
      String.format(java.util.Locale.ROOT, "%02d:%02d", minutes, seconds)
    }
  }

  private fun dp(value: Int, density: Float): Int = (value * density).toInt()

  private inner class OverlayDragListener : View.OnTouchListener {
    private var initialX = 0
    private var initialY = 0
    private var initialTouchX = 0f
    private var initialTouchY = 0f

    override fun onTouch(view: View, event: MotionEvent): Boolean {
      val params = view.layoutParams as? WindowManager.LayoutParams ?: return false
      when (event.action) {
        MotionEvent.ACTION_DOWN -> {
          initialX = params.x
          initialY = params.y
          initialTouchX = event.rawX
          initialTouchY = event.rawY
          return true
        }

        MotionEvent.ACTION_MOVE -> {
          params.x = initialX - (event.rawX - initialTouchX).toInt()
          params.y = initialY + (event.rawY - initialTouchY).toInt()
          try {
            windowManager?.updateViewLayout(view, params)
          } catch (error: IllegalArgumentException) {
            Log.w(TAG, "The rental timer overlay moved after it was removed.", error)
          }
          return true
        }
      }
      return false
    }
  }

  companion object {
    const val ACTION_START = "expo.modules.installedapps.START_RENTAL_TIMER"
    const val ACTION_STOP = "expo.modules.installedapps.STOP_RENTAL_TIMER"
    const val EXTRA_DEADLINE_MS = "deadline_ms"
    const val PREFERENCES_NAME = "loop_rental_timer"
    const val KEY_DEADLINE_MS = "deadline_ms"
    private const val TAG = "LoopRentalTimer"
    private const val NOTIFICATION_CHANNEL_ID = "rental_timer"
    private const val NOTIFICATION_ID = 714
    private const val TICK_INTERVAL_MS = 1000L
    private const val NOTIFICATION_UPDATE_INTERVAL_MS = 30_000L
  }
}
