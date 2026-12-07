package org.getstoop.pushkeys

// What decides a notification's words beside its payload.
internal data class PushSettings(
  // Off, it says neither who nor what.
  val showText: Boolean,
  val serverName: String,
  // More than one server saved on the phone: the server is named.
  val manyServers: Boolean,
  // The account is in more than one space there: the space is named.
  val manySpaces: Boolean,
)

// What a notification says. These are the rules of the app's own
// notifications (notificationContent in
// mobile/src/notifications/content.ts, with core's activityVerb), kept
// the same by one set of cases all three run
// (extensions/notification-service/cases/content.json).
internal data class PushWords(
  val title: String,
  // Empty when there is nowhere to name.
  val subtitle: String,
  val body: String,
) {
  companion object {
    fun of(payload: PushPayload, settings: PushSettings): PushWords {
      val who = if (settings.showText && payload.actorName.isNotEmpty()) payload.actorName else "Someone"
      // A report says who reported a message and names the space, never
      // the message's words, whatever the switch; the server only when
      // more than one is saved.
      // A report about a person says who reported a person and names the
      // server, never the person reported, whatever the switch.
      if (payload.kind == PushPayload.USER_REPORT) {
        return PushWords(title = "$who reported a person", subtitle = "", body = settings.serverName)
      }
      if (payload.kind == PushPayload.REPORT) {
        return PushWords(
          title = "$who reported a message",
          subtitle = if (settings.manyServers) settings.serverName else "",
          body = payload.spaceName,
        )
      }
      val title = if (payload.kind == PushPayload.DIRECT_MESSAGE) {
        if (settings.showText) who else "New direct message"
      } else {
        "$who ${verb(payload.kind)}"
      }
      // Where, nearest first.
      val places = listOf(
        if (payload.channelName.isEmpty()) "" else "#${payload.channelName}",
        if (settings.manySpaces) payload.spaceName else "",
        if (settings.manyServers) settings.serverName else "",
      )
      return PushWords(
        title = title,
        subtitle = places.filter { it.isNotEmpty() }.joinToString(" · "),
        body = if (settings.showText) payload.preview else "",
      )
    }

    // A mention, and any kind not known here, reads as a mention.
    private fun verb(kind: Int): String = when (kind) {
      PushPayload.REPLY -> "replied to you"
      PushPayload.THREAD_REPLY -> "replied in a thread"
      else -> "mentioned you"
    }
  }
}
