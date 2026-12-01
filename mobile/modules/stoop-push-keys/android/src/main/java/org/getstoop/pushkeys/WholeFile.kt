package org.getstoop.pushkeys

import java.io.File
import java.io.FileNotFoundException
import java.io.FileOutputStream
import java.io.IOException

// A small file that is always there whole: written beside itself and
// renamed into place, so a reader (the app, or the messaging service on
// another thread) sees the old bytes or the new and never a part.
internal object WholeFile {
  // A name no ID or key can have (PushNames), so a write cut short
  // leaves nothing that reads as one.
  private const val WRITING = ".writing-"

  @Throws(IOException::class)
  fun write(file: File, bytes: ByteArray) {
    val directory = checkNotNull(file.parentFile)
    if (!directory.isDirectory && !directory.mkdirs() && !directory.isDirectory) {
      throw IOException("could not make ${directory.name}")
    }
    val writing = File.createTempFile(WRITING, null, directory)
    try {
      FileOutputStream(writing).use { out ->
        out.write(bytes)
        out.fd.sync()
      }
      if (!writing.renameTo(file)) throw IOException("could not put ${file.name} in place")
    } finally {
      writing.delete()
    }
  }

  // Null when there is no file; anything else that stops the read is
  // thrown.
  @Throws(IOException::class)
  fun read(file: File): ByteArray? =
    try {
      file.readBytes()
    } catch (missing: FileNotFoundException) {
      // Also what a file that is there and cannot be opened throws.
      if (file.exists()) throw missing
      null
    }

  @Throws(IOException::class)
  fun delete(file: File) {
    if (!file.delete() && file.exists()) throw IOException("could not delete ${file.name}")
  }
}
