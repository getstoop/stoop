package org.getstoop.pushkeys

import java.io.File
import java.security.KeyFactory
import java.security.KeyPairGenerator
import java.security.ProviderException
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec
import java.security.spec.ECPublicKeySpec
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import javax.crypto.AEADBadTagException
import javax.crypto.Cipher
import javax.crypto.KeyAgreement
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

// The Keystore's place in the tests: AES-256-GCM under a key held here,
// which a test can lose or have fail.
internal class TestWrap : PushKeyWrap {
  private var key: SecretKey? = null
  var fault: Exception? = null

  fun loseKey() {
    key = null
  }

  override fun seal(plain: ByteArray): ByteArray {
    fault?.let { throw it }
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, key ?: KeyGenerator.getInstance("AES").apply { init(256) }.generateKey().also { key = it })
    return cipher.iv + cipher.doFinal(plain)
  }

  override fun open(sealed: ByteArray): ByteArray? {
    fault?.let { throw it }
    if (sealed.size < 12 + 16) return null
    val held = key ?: return null
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, held, GCMParameterSpec(128, sealed, 0, 12))
    return try {
      cipher.doFinal(sealed, 12, sealed.size - 12)
    } catch (_: AEADBadTagException) {
      null
    }
  }
}

class PushKeyFilesTests {
  @get:Rule val folder = TemporaryFolder()

  private val wrap = TestWrap()
  private val directory: File by lazy { File(folder.root, "push-keys") }
  private val files: PushKeyFiles by lazy { PushKeyFiles(directory, wrap) }

  private fun refusal(run: () -> Unit): String {
    try {
      run()
    } catch (refused: PushKeysException) {
      return refused.code
    }
    fail("nothing was refused")
    return ""
  }

  @Test
  fun keepsOneSealedFilePerId() {
    val stored = files.ensure("aaa111")
    files.ensure("bbb222")
    assertEquals(listOf("aaa111.key", "bbb222.key"), directory.list()?.sorted())
    val file = File(directory, "aaa111.key").readBytes()
    // The nonce, the 113 bytes, the tag.
    assertEquals(12 + 113 + 16, file.size)
    assertArrayEquals(stored, wrap.open(file))
    // Nothing of the keys is there in the clear.
    val scalar = stored.copyOfRange(0, 32).toList()
    assertFalse(file.toList().windowed(32).contains(scalar))
  }

  @Test
  fun ensureAnswersTheSamePairEachTime() {
    val first = files.ensure("aaa111")
    assertArrayEquals(first, files.ensure("aaa111"))
    assertArrayEquals(first, PushKeyFiles(directory, wrap).ensure("aaa111"))
    assertArrayEquals(first, files.read("aaa111"))
    assertFalse(first.contentEquals(files.ensure("bbb222")))
  }

  @Test
  fun callsAtOnceForOneIdGetOnePair() {
    val pool = Executors.newFixedThreadPool(8)
    try {
      val made = pool.invokeAll(List(16) { Callable { PushKeyFiles(directory, wrap).ensure("aaa111").toList() } })
        .map { it.get() }
      assertEquals(1, made.toSet().size)
    } finally {
      pool.shutdownNow()
    }
  }

  @Test
  fun theStoredBytesAreKeysAPushOpensWith() {
    val stored = files.ensure("aaa111")
    assertEquals(WebPush.Keys.STORED_LENGTH, stored.size)
    val keys = checkNotNull(WebPush.Keys.stored(stored))
    assertEquals(65, keys.publicKey.size)
    assertEquals(16, keys.auth.size)

    // The public key is the scalar's: a sender agreeing with it reaches
    // the secret the private key reaches.
    val factory = KeyFactory.getInstance("EC")
    val sender = KeyPairGenerator.getInstance("EC").apply { initialize(ECGenParameterSpec("secp256r1")) }.generateKeyPair()
    val point = checkNotNull(P256.point(keys.publicKey))
    val sent = KeyAgreement.getInstance("ECDH").apply {
      init(sender.private)
      doPhase(factory.generatePublic(ECPublicKeySpec(point, P256.spec)), true)
    }.generateSecret()
    val received = KeyAgreement.getInstance("ECDH").apply {
      init(keys.privateKey)
      doPhase(factory.generatePublic(ECPublicKeySpec((sender.public as ECPublicKey).w, P256.spec)), true)
    }.generateSecret()
    assertArrayEquals(sent, received)
  }

  @Test
  fun noFileIsNoKeys() {
    assertNull(files.read("aaa111"))
    assertEquals(emptyList<String>(), files.all().map { it.id })
    assertFalse(directory.exists())
  }

  @Test
  fun aFileWhoseWrappingKeyIsGoneIsNoKeysAndEnsureReplacesIt() {
    val first = files.ensure("aaa111")
    wrap.loseKey()
    assertNull(files.read("aaa111"))
    val second = files.ensure("aaa111")
    assertFalse(first.contentEquals(second))
    assertArrayEquals(second, files.read("aaa111"))
    assertEquals(listOf("aaa111.key"), directory.list()?.toList())
  }

  @Test
  fun aFileWhoseTagFailsIsNoKeys() {
    val first = files.ensure("aaa111")
    val file = File(directory, "aaa111.key")
    file.writeBytes(file.readBytes().also { it[40] = (it[40] + 1).toByte() })
    assertNull(files.read("aaa111"))
    // Too short to hold a nonce and a tag.
    file.writeBytes(ByteArray(5))
    assertNull(files.read("aaa111"))
    assertFalse(first.contentEquals(files.ensure("aaa111")))
  }

  @Test
  fun aFileThatOpensToNoKeyPairIsNoKeys() {
    files.ensure("aaa111")
    val file = File(directory, "aaa111.key")
    // iOS's 48 bytes, and 113 that are no scalar and no point.
    for (other in listOf(ByteArray(48) { 1 }, ByteArray(113))) {
      file.writeBytes(wrap.seal(other))
      assertNull(files.read("aaa111"))
    }
    assertNotNull(WebPush.Keys.stored(files.ensure("aaa111")))
  }

  @Test
  fun aFaultOfTheWrapIsFailedAndNeverNoKeys() {
    val first = files.ensure("aaa111")
    val before = File(directory, "aaa111.key").readBytes()
    wrap.fault = ProviderException("the Keystore is busy")
    assertEquals(PushKeysException.FAILED, refusal { files.read("aaa111") })
    assertEquals(PushKeysException.FAILED, refusal { files.ensure("aaa111") })
    assertEquals(PushKeysException.FAILED, refusal { files.ensure("bbb222") })
    assertEquals(emptyList<String>(), files.all().map { it.id })
    // Nothing was made again: the fault passes and the keys are as they were.
    assertArrayEquals(before, File(directory, "aaa111.key").readBytes())
    assertEquals(listOf("aaa111.key"), directory.list()?.toList())
    wrap.fault = null
    assertArrayEquals(first, files.ensure("aaa111"))
  }

  @Test
  fun aFaultOfTheFileSystemIsFailedAndNeverNoKeys() {
    // A directory where the file belongs: there, and not to be read.
    assertTrue(File(directory, "aaa111.key").mkdirs())
    assertEquals(PushKeysException.FAILED, refusal { files.read("aaa111") })
    assertEquals(PushKeysException.FAILED, refusal { files.ensure("aaa111") })
    assertTrue(File(directory, "aaa111.key").isDirectory)
    // Nowhere to write: a file where the directory belongs.
    val blocked = PushKeyFiles(folder.newFile("not-a-directory"), wrap)
    assertEquals(PushKeysException.FAILED, refusal { blocked.ensure("aaa111") })
  }

  @Test
  fun deleteForgetsOneIdsKeys() {
    val kept = files.ensure("aaa111")
    files.ensure("bbb222")
    files.delete("bbb222")
    files.delete("bbb222")
    files.delete("never-had-any")
    assertNull(files.read("bbb222"))
    assertArrayEquals(kept, files.read("aaa111"))
    assertEquals(listOf("aaa111.key"), directory.list()?.toList())
  }

  @Test
  fun allListsEveryIdThatHasKeys() {
    val second = files.ensure("bbb222")
    val first = files.ensure("aaa111")
    files.ensure("ccc333")
    // What is no key file, and one that no longer opens.
    File(directory, ".writing-123.tmp").writeBytes(ByteArray(141))
    File(directory, "notes.txt").writeText("x")
    File(directory, "not a name.key").writeBytes(ByteArray(141))
    File(directory, "ccc333.key").writeBytes(ByteArray(141))

    val all = files.all()
    assertEquals(listOf("aaa111", "bbb222"), all.map { it.id })
    assertArrayEquals(first, all[0].stored)
    assertArrayEquals(second, all[1].stored)
  }

  @Test
  fun takesOnlyAValidName() {
    val long = "a".repeat(64)
    for (name in listOf("a", "0", "A-b_9", "local-server-1", long)) {
      assertTrue(name, PushNames.isValid(name))
    }
    for (name in listOf("", "-a", "_a", "a.b", "a/b", "../a", "a b", "a\n", "é", long + "a")) {
      assertFalse(name, PushNames.isValid(name))
      assertEquals(PushKeysException.INVALID_NAME, refusal { files.ensure(name) })
      assertEquals(PushKeysException.INVALID_NAME, refusal { files.read(name) })
      assertEquals(PushKeysException.INVALID_NAME, refusal { files.delete(name) })
    }
    assertFalse(directory.exists())
  }
}
