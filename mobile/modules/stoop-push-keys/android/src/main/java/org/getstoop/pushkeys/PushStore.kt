package org.getstoop.pushkeys

import java.io.File

// Small values the app leaves for the messaging service, which cannot
// ask JavaScript anything: one file per key,
//
//   <directory>/<key>.json
//
// holding the value's JSON text as UTF-8, replaced whole on each write.
// Not encrypted beyond the app's own storage: what is here (the mirror,
// PushMirror.kt) is settings and names, no key. Like the keys, it is in
// no backup and goes with the app.
internal class PushStore(private val directory: File) {
  fun get(key: String): String? {
    val file = file(key)
    try {
      return WholeFile.read(file)?.toString(Charsets.UTF_8)
    } catch (fault: Exception) {
      throw PushKeysException.failed("reading '$key'", fault)
    }
  }

  fun set(key: String, value: String) {
    val file = file(key)
    try {
      WholeFile.write(file, value.toByteArray(Charsets.UTF_8))
    } catch (fault: Exception) {
      throw PushKeysException.failed("writing '$key'", fault)
    }
  }

  fun remove(key: String) {
    val file = file(key)
    try {
      WholeFile.delete(file)
    } catch (fault: Exception) {
      throw PushKeysException.failed("removing '$key'", fault)
    }
  }

  private fun file(key: String): File {
    PushNames.check(key)
    return File(directory, "$key.json")
  }
}
