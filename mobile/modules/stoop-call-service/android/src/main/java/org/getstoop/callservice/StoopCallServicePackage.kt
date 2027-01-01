package org.getstoop.callservice

import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package
import expo.modules.core.interfaces.ReactActivityLifecycleListener

// Expo's autolinking finds this by its file's name. It has AppInFront
// listen from the process's start, before any activity, and gives each
// activity of the app BackInCall.
class StoopCallServicePackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) =
          application.registerActivityLifecycleCallbacks(AppInFront)
      })

  override fun createReactActivityLifecycleListeners(
    activityContext: Context
  ): List<ReactActivityLifecycleListener> = listOf(BackInCall())
}
