package org.getstoop.callservice

import android.content.Context
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

// Expo finds this by its name, and gives each activity of the app what
// it lists.
class StoopCallServicePackage : Package {
  override fun createReactActivityLifecycleListeners(
    activityContext: Context
  ): List<ReactActivityLifecycleListener> = listOf(BackInCall())
}
