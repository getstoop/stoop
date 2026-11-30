package org.getstoop.pushkeys

// A key pair's ID and a stored value's key: a letter or digit, then
// letters, digits, "-" and "_", 64 characters at most, the rule
// PushGroup.swift keeps on iOS. Each becomes a file's name, so nothing
// else is let in.
internal object PushNames {
  private val valid = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,63}")

  fun isValid(name: String): Boolean = valid.matches(name)

  fun check(name: String) {
    if (!isValid(name)) throw PushKeysException(PushKeysException.INVALID_NAME, "Not a valid ID or key: '$name'")
  }
}

// What a call is refused with; the module hands JavaScript the code
// (mobile/src/push/keys.ts reads it). iOS has two more, for a build
// without its app group and for a keychain still locked, and neither
// happens here: the files need no entitlement, and nothing runs before
// the phone's first unlock.
internal class PushKeysException(val code: String, message: String, cause: Throwable? = null) :
  Exception(message, cause) {
  companion object {
    const val INVALID_NAME = "ERR_PUSH_KEYS_INVALID_NAME"

    // Anything the Keystore or the file system refused.
    const val FAILED = "ERR_PUSH_KEYS_FAILED"

    fun failed(doing: String, cause: Throwable) =
      PushKeysException(FAILED, "Could not finish $doing: ${cause.message ?: cause.javaClass.simpleName}", cause)
  }
}
