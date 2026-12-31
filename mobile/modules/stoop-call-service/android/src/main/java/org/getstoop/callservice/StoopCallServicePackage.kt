package org.getstoop.callservice

import android.app.Application
import android.content.Context
import expo.modules.core.interfaces.ApplicationLifecycleListener
import expo.modules.core.interfaces.Package

// Has AppInFront listen from the process's start, before any activity.
// Expo's autolinking finds this by its file's name.
class StoopCallServicePackage : Package {
  override fun createApplicationLifecycleListeners(context: Context): List<ApplicationLifecycleListener> =
    listOf(
      object : ApplicationLifecycleListener {
        override fun onCreate(application: Application) =
          application.registerActivityLifecycleCallbacks(AppInFront)
      })
}
