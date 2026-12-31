package org.getstoop.callservice

import android.app.Activity
import android.app.Application
import android.os.Bundle
import com.facebook.react.ReactActivity

// Whether the app is in front: its activity, the one React Native draws
// in, is started. A pause alone doesn't count, as React Native's AppState
// has it: a tap on a notification with the app in front pauses the
// activity for a moment and never stops it. Another activity that covers
// it does stop it, one of this app's included.
//
// Heard from the process's start (StoopCallServicePackage), so it is
// right whenever the JavaScript loads.
object AppInFront : Application.ActivityLifecycleCallbacks {
  // Counted, since a new activity may start before the last one stops.
  // Changed on the main thread alone.
  private var started = 0

  @Volatile
  var inFront = false
    private set

  // The module's to pass on.
  @Volatile
  var onChange: (inFront: Boolean) -> Unit = {}

  override fun onActivityStarted(activity: Activity) = count(activity, 1)

  override fun onActivityStopped(activity: Activity) = count(activity, -1)

  private fun count(activity: Activity, change: Int) {
    if (activity !is ReactActivity) return
    started += change
    val now = started > 0
    if (now == inFront) return
    inFront = now
    onChange(now)
  }

  override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) = Unit

  override fun onActivityResumed(activity: Activity) = Unit

  override fun onActivityPaused(activity: Activity) = Unit

  override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) = Unit

  override fun onActivityDestroyed(activity: Activity) = Unit
}
