package org.getstoop.pushkeys

import org.json.JSONException
import org.json.JSONObject

// What the app leaves for the wording of a push
// (mobile/src/push/mirror.ts writes it, under the key below):
//
//   { "showText": true,
//     "servers": { "<local server ID>": { "name": "Elm Street", "spaces": 3 } } }
//
// A value may not have been written yet, so every part can be missing.
// What is missing is read the careful way: the text hidden, the server
// not named, the space named.
internal class PushMirror(json: String?) {
  class Server(
    val name: String,
    // How many spaces the account is in there, when the app knew.
    val spaces: Int?,
  )

  val showText: Boolean?
  val servers: Map<String, Server>

  init {
    val mirrored = try {
      json?.let { JSONObject(it) }
    } catch (_: JSONException) {
      null
    }
    // A number is not a switch: only a JSON true or false counts.
    showText = mirrored?.opt("showText") as? Boolean
    val saved = mirrored?.opt("servers") as? JSONObject
    val read = mutableMapOf<String, Server>()
    for (id in saved?.keys() ?: emptyList<String>().iterator()) {
      val server = saved?.opt(id) as? JSONObject ?: continue
      read[id] = Server(server.opt("name") as? String ?: "", JsonValues.integer(server.opt("spaces")))
    }
    servers = read
  }

  // How a push from this server is worded.
  fun settings(serverId: String): PushSettings {
    val server = servers[serverId]
    return PushSettings(
      showText = showText ?: false,
      serverName = server?.name ?: "",
      manyServers = servers.size > 1,
      manySpaces = server?.spaces?.let { it > 1 } ?: true,
    )
  }

  // Whether this server is the only one the phone has saved.
  fun isOnlyServer(serverId: String): Boolean = servers.size == 1 && serverId in servers

  companion object {
    const val STORE_KEY = "push-mirror"
  }
}
