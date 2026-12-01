package org.getstoop.pushkeys

import android.app.NotificationChannel
import android.app.NotificationManager
import android.os.Build
import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationContent
import expo.modules.notifications.notifications.model.NotificationRequest
import expo.modules.notifications.notifications.triggers.ChannelAwareTrigger
import expo.modules.notifications.service.ExpoFirebaseMessagingService
import expo.modules.notifications.service.NotificationsService
import org.json.JSONObject

// Receives the relay's FCM message, the app running or not: data alone,
// the Web Push body in base64 under "c". Android shows nothing for such
// a message, so this opens it and hands expo-notifications the
// notification the app would have made (PushNotification). A push that
// can't be read shows nothing.
//
// The manifest names this for MESSAGING_EVENT at the default priority,
// ahead of the library's own service (priority -1), which it extends:
// the token and a message without "c" stay the library's.
//
// EXPO INTERNALS: the expo.modules.notifications classes used here are
// not documented API of expo-notifications. This file is the only one
// that names them, so check it on every Expo upgrade.
class PushMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val body = remoteMessage.data[BODY_KEY] ?: return super.onMessageReceived(remoteMessage)
    try {
      val mirror = PushFiles.storedValue(this, PushMirror.STORE_KEY)
      val notification = PushNotification.of(body, PushFiles.candidates(this), mirror) ?: return
      ensureChannel()
      post(notification)
    } catch (_: Throwable) {
      // Anyone can send a message: whatever it throws, an Error
      // included, it is no notification, never a crash.
    }
  }

  // The process may have started for this message, before the app made
  // its channel. One that exists is left as the person has set it.
  private fun ensureChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = getSystemService(NotificationManager::class.java) ?: return
    if (manager.getNotificationChannel(CHANNEL_ID) != null) return
    manager.createNotificationChannel(
      NotificationChannel(CHANNEL_ID, CHANNEL_NAME, NotificationManager.IMPORTANCE_HIGH))
  }

  // The request the library builds for the app's own
  // scheduleNotificationAsync with a channel trigger
  // (mobile/src/notifications/present.ts), presented at once in every
  // state, the app in front or not. The app's notification handler is
  // not asked: it always says show, and it can't answer while the app
  // is still starting.
  private fun post(notification: PushNotification) {
    val content = NotificationContent.Builder()
      .setTitle(notification.title)
      .setSubtitle(notification.subtitle)
      .setText(notification.body)
      .setBody(JSONObject(notification.data))
      .useDefaultSound()
      .setVibrationPattern(null)
      .setAutoDismiss(true)
      .build()
    val request = NotificationRequest(notification.identifier, content, ChannelAwareTrigger(CHANNEL_ID))
    NotificationsService.present(this, Notification(request))
  }

  private companion object {
    const val BODY_KEY = "c"

    // The app's one channel (mobile/src/notifications/channel.ts).
    const val CHANNEL_ID = "activity"
    const val CHANNEL_NAME = "Mentions and messages"
  }
}
