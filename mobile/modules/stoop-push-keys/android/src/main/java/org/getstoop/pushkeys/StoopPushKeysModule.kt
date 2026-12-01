package org.getstoop.pushkeys

import android.content.Context
import android.util.Base64
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// What encrypted push needs on the phone before any push arrives, the
// Android side of StoopPushKeysModule.swift: a P-256 key pair and an
// auth secret per subscription (PushKeyFiles.kt), and a few values the
// app leaves for the messaging service (PushStore.kt). PushFiles.kt
// says where both are kept.
//
// A private key never leaves this module: JavaScript gets the public
// half and the auth secret, which are what a subscription tells the
// server. A function rejects with ERR_PUSH_KEYS_INVALID_NAME for an ID
// or key it will not take, and ERR_PUSH_KEYS_FAILED for the rest.
class StoopPushKeysModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("StoopPushKeys")

    // The ID's keys, made if it has none: { p256dh, auth }, base64url
    // without padding.
    AsyncFunction("ensureKeys") { id: String ->
      coded {
        val keys = subscription(PushFiles.keys(context).ensure(id))
        mapOf("p256dh" to base64url(keys.publicKey), "auth" to base64url(keys.auth))
      }
    }

    // The ID's public key (p256dh), or null when it has no keys.
    AsyncFunction("publicKey") { id: String ->
      coded { PushFiles.keys(context).read(id)?.let { base64url(subscription(it).publicKey) } }
    }

    AsyncFunction("deleteKeys") { id: String ->
      coded { PushFiles.keys(context).delete(id) }
    }

    // The store: a value is JSON text, as JavaScript wrote it.
    AsyncFunction("getItem") { key: String ->
      coded { PushFiles.store(context).get(key) }
    }

    AsyncFunction("setItem") { key: String, value: String ->
      coded { PushFiles.store(context).set(key, value) }
    }

    AsyncFunction("removeItem") { key: String ->
      coded { PushFiles.store(context).remove(key) }
    }

    // Who a subscription's pushes go to (PushTarget.kt): the package
    // name, and whether the build has its Firebase config. Never rejects.
    AsyncFunction("fcmTarget") {
      val context = appContext.reactContext
      mapOf(
        "appId" to (context?.let(PushTarget::appId) ?: ""),
        "configured" to (context?.let(PushTarget::configured) ?: false),
      )
    }
  }

  // The stored bytes as keys; what PushKeyFiles hands out always reads.
  private fun subscription(stored: ByteArray): WebPush.Keys =
    WebPush.Keys.stored(stored) ?: throw PushKeysException(PushKeysException.FAILED, "The stored keys are not a key pair")

  private fun base64url(bytes: ByteArray): String =
    Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)

  // JavaScript reads a refusal's code, so it is passed on as one.
  private inline fun <Result> coded(run: () -> Result): Result =
    try {
      run()
    } catch (refused: PushKeysException) {
      throw CodedException(refused.code, refused.message, refused.cause)
    }
}
