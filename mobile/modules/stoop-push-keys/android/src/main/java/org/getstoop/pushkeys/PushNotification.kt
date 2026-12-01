package org.getstoop.pushkeys

// The notification a push becomes: what the app's own notification for
// the same activity item would be (notificationContent in
// mobile/src/notifications/content.ts), so a tap opens the message and
// a read clears it either way.
internal data class PushNotification(
  // The server's local ID and the entry's key: a conversation or a
  // thread holds one notification, each message replacing the last.
  val identifier: String,
  val title: String,
  // Null when there is nowhere to name.
  val subtitle: String?,
  val body: String,
  // The app's NotificationData.
  val data: Map<String, Any>,
) {
  companion object {
    // Null when the push shows nothing: it has no body, or none this
    // phone can read (PushReader). The mirror is the app's stored JSON
    // (PushMirror); what it lacks is read the careful way.
    fun of(body: String?, keys: List<PushReader.Candidate>, mirror: String?): PushNotification? {
      val payload = PushReader.read(body ?: return null, keys) ?: return null
      val words = PushWords.of(payload, PushMirror(mirror).settings(payload.serverId))
      return PushNotification(
        identifier = "${payload.serverId}:${payload.entryKey}",
        title = words.title,
        subtitle = words.subtitle.ifEmpty { null },
        body = words.body,
        data = payload.data,
      )
    }
  }
}
