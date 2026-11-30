package org.getstoop.pushkeys

import android.content.Context
import java.io.File

// Where push keeps its files on the phone, both under the app's
// no-backup files directory, which Android leaves out of every backup:
//
//   <noBackupFilesDir>/push-keys/<ID>.key      PushKeyFiles
//   <noBackupFilesDir>/push-store/<key>.json   PushStore
internal object PushFiles {
  fun keys(context: Context) = PushKeyFiles(File(context.noBackupFilesDir, "push-keys"), PushKeystore)

  fun store(context: Context) = PushStore(File(context.noBackupFilesDir, "push-store"))

  // The two reads the messaging service makes. It runs in the app's
  // process with no JavaScript, and neither throws.

  // Every ID's keys, to try on a push (PushReader).
  fun candidates(context: Context): List<PushReader.Candidate> = keys(context).all()

  // A stored value's JSON text, or null when there is none to read.
  fun storedValue(context: Context, key: String): String? =
    try {
      store(context).get(key)
    } catch (_: PushKeysException) {
      null
    }
}
