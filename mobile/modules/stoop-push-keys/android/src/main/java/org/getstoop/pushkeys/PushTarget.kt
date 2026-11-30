package org.getstoop.pushkeys

import android.annotation.SuppressLint
import android.content.Context

// Who a subscription's pushes go to, which the relay must be told: the
// app's package name. Firebase Cloud Messaging has no sandbox, so there
// is no environment as on iOS, only whether this build can register at
// all.
internal object PushTarget {
  fun appId(context: Context): String = context.packageName

  // Whether the build was made with a google-services.json. The Google
  // services Gradle plugin turns that file into string resources, and
  // google_app_id is the one Firebase itself starts from; a build
  // without the file has none. Asked by name because there is no R
  // field to name in a build without it.
  @SuppressLint("DiscouragedApi")
  fun configured(context: Context): Boolean =
    context.resources.getIdentifier("google_app_id", "string", context.packageName) != 0
}
