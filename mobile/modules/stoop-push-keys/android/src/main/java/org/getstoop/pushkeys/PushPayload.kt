package org.getstoop.pushkeys

import org.json.JSONException
import org.json.JSONObject

// The payload a push decrypts to, version 1
// (docs/architecture/push-payload.md): every field always present, an
// unknown version refused, unknown fields ignored.
internal data class PushPayload(
  val serverId: String,
  val itemId: String,
  val kind: Int,
  val spaceId: String,
  val channelId: String,
  val threadRootId: String,
  val messageId: String,
  val inChannel: Boolean,
  val actorName: String,
  val preview: String,
  val spaceName: String,
  val channelName: String,
  val waiting: Int,
) {
  // The app's NotificationData (mobile/src/notifications/content.ts):
  // where a tap goes. The kind stays a JSON number.
  val data: Map<String, Any>
    get() = mapOf(
      "serverId" to serverId,
      "itemId" to itemId,
      "kind" to kind,
      "spaceId" to spaceId,
      "channelId" to channelId,
      "threadRootId" to threadRootId,
      "messageId" to messageId,
      "inChannel" to inChannel,
    )

  // The entry this item stands for, as core's activityEntryKey has it
  // (web/src/core/activity.ts): for a direct message or a thread reply its
  // thread, or its conversation outside one and for a reply also sent
  // there; anything else the item itself.
  val entryKey: String
    get() = when (kind) {
      DIRECT_MESSAGE, THREAD_REPLY -> {
        val sentToConversation = spaceId.isEmpty() && inChannel
        if (threadRootId.isEmpty() || sentToConversation) channelId else threadRootId
      }
      else -> itemId
    }

  companion object {
    const val VERSION = 1

    // chat.v1.ActivityKind.
    const val REPLY = 2
    const val DIRECT_MESSAGE = 3
    const val THREAD_REPLY = 4

    // A message reported to a space's moderators, which names the space
    // and no channel or message.
    const val REPORT = 5

    // A person reported to the server's admins, which names nothing: a
    // tap opens the server's Reports.
    const val USER_REPORT = 6

    // Null for anything that is not a whole version 1 payload: not JSON, a
    // missing or mistyped field, or an ID a tap can't do without left
    // empty (as the app's notificationData refuses it): the channel and
    // the message, or for a report, which opens its space's Reports, the
    // space.
    fun parse(json: String): PushPayload? {
      val fields = try {
        JSONObject(json)
      } catch (_: JSONException) {
        return null
      }
      if (JsonValues.integer(fields.opt("v")) != VERSION) return null
      val payload = PushPayload(
        serverId = filled(fields, "serverId") ?: return null,
        itemId = filled(fields, "itemId") ?: return null,
        kind = JsonValues.integer(fields.opt("kind")) ?: return null,
        spaceId = fields.opt("spaceId") as? String ?: return null,
        channelId = fields.opt("channelId") as? String ?: return null,
        threadRootId = fields.opt("threadRootId") as? String ?: return null,
        messageId = fields.opt("messageId") as? String ?: return null,
        inChannel = fields.opt("inChannel") as? Boolean ?: return null,
        actorName = fields.opt("actorName") as? String ?: return null,
        preview = fields.opt("preview") as? String ?: return null,
        spaceName = fields.opt("spaceName") as? String ?: return null,
        channelName = fields.opt("channelName") as? String ?: return null,
        waiting = JsonValues.integer(fields.opt("waiting")) ?: return null,
      )
      val whole = if (payload.kind == USER_REPORT) {
        true
      } else if (payload.kind == REPORT) {
        payload.spaceId.isNotEmpty()
      } else {
        payload.channelId.isNotEmpty() && payload.messageId.isNotEmpty()
      }
      return payload.takeIf { whole }
    }

    private fun filled(fields: JSONObject, name: String): String? =
      (fields.opt(name) as? String)?.takeIf { it.isNotEmpty() }
  }
}

internal object JsonValues {
  // A JSON whole number that fits an Int. True and false are Booleans
  // here, and a number in quotes a String, so neither passes.
  fun integer(value: Any?): Int? {
    val number = (value as? Number)?.toDouble() ?: return null
    val whole = number.toInt()
    return if (whole.toDouble() == number) whole else null
  }
}
