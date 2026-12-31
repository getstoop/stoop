package org.getstoop.callservice

import android.app.Activity
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import expo.modules.core.interfaces.ReactActivityLifecycleListener

// Back out of the app during a call puts the app in the background, as
// Home does, and the call goes on. Left to itself, Android 12 and later
// does that only for an app opened from its icon. Opened any other way (a
// notification, a link), it finishes the activity, which ends the call
// (CallProvider.tsx).
//
// This is the last to be asked. React Native's own callback is added
// after this one, so it comes before it, and hands Back to JavaScript.
// Only once nothing there has a use for it (a sheet to close, a screen to
// go back from), or it asks to leave the app (BackHandler.exitApp), does
// React Native step aside and let Back come here.
class BackInCall : ReactActivityLifecycleListener {
  private lateinit var toBackground: OnBackPressedCallback

  override fun onCreate(activity: Activity, savedInstanceState: Bundle?) {
    toBackground = object : OnBackPressedCallback(false) {
      override fun handleOnBackPressed() {
        activity.moveTaskToBack(true)
      }
    }
    (activity as ComponentActivity).onBackPressedDispatcher.addCallback(toBackground)
  }

  // Each press of Back, before JavaScript hears of it. It is never
  // answered here: this only settles what becomes of one nobody takes.
  override fun onBackPressed(): Boolean {
    toBackground.isEnabled = CallService.isRunning
    return false
  }
}
