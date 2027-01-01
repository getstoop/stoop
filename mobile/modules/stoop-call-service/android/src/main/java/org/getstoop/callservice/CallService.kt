package org.getstoop.callservice

import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationChannelCompat
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext

// What the notification says of the call: its line, and the link a tap
// on it opens.
class CallNotice(val text: String, val link: String)

// Keeps a voice call going while the app is not in front: a foreground
// service of the microphone type, with the ongoing notification Android
// asks of one. It carries none of the call, which is JavaScript's
// (mobile/src/call); it is what lets that go on. While it runs:
//
// - the system leaves the process running and lets it hear the
//   microphone;
// - the processor stays awake with the screen off (the wake lock);
// - JavaScript's timers run. React Native stops them all while its
//   activity is paused, unless a headless task is running, and the call's
//   connection and its server's socket both live by them (their pings,
//   their retries). So one runs for as long as this does, and does
//   nothing itself (index.ts registers it).
//
// Refused notifications, it runs all the same and shows none.
class CallService : Service() {
  // Gives back what hold() took.
  private var letGo: () -> Unit = {}

  override fun onBind(intent: Intent): IBinder? = null

  override fun onStartCommand(intent: Intent, flags: Int, startId: Int): Int {
    // Started again while it runs, it goes on as it is: what it says has
    // been brought up to date already (describe).
    if (intent.action == ACTION_LEAVE) onLeave() else if (running == null) hold()
    // The call dies with the process: there is nothing to start again.
    return START_NOT_STICKY
  }

  private fun hold() {
    NotificationManagerCompat.from(this).createNotificationChannel(
      NotificationChannelCompat.Builder(CHANNEL_ID, NotificationManagerCompat.IMPORTANCE_LOW)
        .setName("Calls")
        .setVibrationEnabled(false)
        .setShowBadge(false)
        .build())
    val shown = notification()
    try {
      ServiceCompat.startForeground(
        this, NOTIFICATION_ID, shown, ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE)
    } catch (_: RuntimeException) {
      // The app went to the background as the service started, where
      // Android refuses it the microphone (a SecurityException or an
      // IllegalStateException, by version): the call can't go on there.
      onLeave()
      return
    }
    running = this
    val awake = getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "stoop:call")
    awake.acquire()
    val react = checkNotNull((application as ReactApplication).reactHost?.currentReactContext) {
      "A call is started from JavaScript."
    }
    val tasks = HeadlessJsTaskContext.getInstance(react)
    val task = tasks.startTask(HeadlessJsTaskConfig(TASK, Arguments.createMap(), 0, true))
    letGo = {
      tasks.finishTask(task)
      awake.release()
    }
  }

  override fun onDestroy() {
    running = null
    letGo()
    super.onDestroy()
  }

  private fun notification(): Notification {
    val look = packageManager.getApplicationInfo(packageName, PackageManager.GET_META_DATA).metaData
    val open = Intent(Intent.ACTION_VIEW, Uri.parse(notice.link)).setPackage(packageName)
    val leave = Intent(this, CallService::class.java).setAction(ACTION_LEAVE)
    val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setContentTitle("In a call")
      .setContentText(notice.text)
      .setSmallIcon(look.getInt("$LOOK.default_notification_icon"))
      .setColor(ContextCompat.getColor(this, look.getInt("$LOOK.default_notification_color")))
      .setContentIntent(PendingIntent.getActivity(this, 0, open, flags))
      .addAction(0, "Leave", PendingIntent.getService(this, 0, leave, flags))
      .setOngoing(true)
      .setSilent(true)
      .build()
  }

  // Used on the main thread alone.
  companion object {
    private const val ACTION_LEAVE = "org.getstoop.callservice.LEAVE"
    private const val CHANNEL_ID = "calls"
    private const val NOTIFICATION_ID = 1

    // The name index.ts registers the headless task under.
    private const val TASK = "StoopCall"

    // Where expo-notifications' config plugin puts the icon and colour of
    // app.json, in the app's manifest.
    private const val LOOK = "expo.modules.notifications"

    private var running: CallService? = null
    val isRunning get() = running != null
    private var notice = CallNotice("", "")

    // The call is to be left: Leave was pressed, or the service can't
    // run. The module's to pass on.
    var onLeave: () -> Unit = {}

    // What the notification says, from now or from when the service
    // starts.
    fun describe(next: CallNotice) {
      notice = next
      val service = running ?: return
      service.getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, service.notification())
    }

    fun stopRunning() {
      running?.stopSelf()
    }
  }
}
