package org.getstoop.callservice

import android.content.Context
import android.content.Intent
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// The app's hold on CallService: what its notification says, and when it
// runs. All of that is done on the main thread, the service's own, so it
// happens in the order it was asked for. It also passes on whether the
// app is in front (AppInFront).
class StoopCallServiceModule : Module() {
  // How many calls have started the service and not yet stopped it. More
  // than one only when Android makes the app's activity anew in a call: a
  // call joined there may start before the one left has finished closing,
  // whose stop must not take the service from it.
  private var calls = 0

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("StoopCallService")

    Events("onLeave", "onInFront")

    OnCreate {
      CallService.onLeave = { sendEvent("onLeave", emptyMap<String, Any>()) }
      AppInFront.onChange = { inFront -> sendEvent("onInFront", mapOf("inFront" to inFront)) }
    }

    Function("isInFront") { AppInFront.inFront }

    AsyncFunction("describe") { text: String, link: String ->
      CallService.describe(CallNotice(text, link))
    }.runOnQueue(Queues.MAIN)

    // A plain start, not startForegroundService: a call is joined with
    // the app in front, where that is allowed, and the system then holds
    // the service to no deadline for showing its notification. It rejects
    // when refused, as it is once the app has gone to the background. The
    // call is counted either way, since its stop comes either way.
    //
    // Unit, or its result would be startService's: a ComponentName, which
    // Expo has no JavaScript value for and rejects the promise over.
    AsyncFunction<Unit>("start") {
      calls += 1
      context.startService(Intent(context, CallService::class.java))
    }.runOnQueue(Queues.MAIN)

    AsyncFunction<Unit>("stop") {
      calls -= 1
      if (calls == 0) context.stopService(Intent(context, CallService::class.java))
    }.runOnQueue(Queues.MAIN)

    // The JavaScript is going (a development build reloading), and the
    // call with it.
    OnDestroy { CallService.stopRunning() }
  }
}
