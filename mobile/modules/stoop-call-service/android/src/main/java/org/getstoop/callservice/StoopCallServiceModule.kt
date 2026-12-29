package org.getstoop.callservice

import android.content.Context
import android.content.Intent
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// The app's hold on CallService: what its notification says, and when it
// runs. Everything is done on the main thread, the service's own, so it
// happens in the order it was asked for.
class StoopCallServiceModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("StoopCallService")

    Events("onLeave")

    OnCreate { CallService.onLeave = { sendEvent("onLeave", emptyMap<String, Any>()) } }

    AsyncFunction("describe") { text: String, link: String ->
      CallService.describe(CallNotice(text, link))
    }.runOnQueue(Queues.MAIN)

    // A plain start, not startForegroundService: a call is joined with
    // the app in front, where that is allowed, and the system then holds
    // the service to no deadline for showing its notification. Refused
    // because the app has gone to the background since, the call can't go
    // on there, and is left.
    AsyncFunction("start") {
      try {
        context.startService(Intent(context, CallService::class.java))
      } catch (_: IllegalStateException) {
        CallService.onLeave()
      }
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("stop") {
      context.stopService(Intent(context, CallService::class.java))
    }.runOnQueue(Queues.MAIN)

    // The JavaScript is going (a development build reloading), and the
    // call with it.
    OnDestroy { CallService.stopRunning() }
  }
}
