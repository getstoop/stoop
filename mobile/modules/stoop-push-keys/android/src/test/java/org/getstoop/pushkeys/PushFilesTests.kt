package org.getstoop.pushkeys

import android.content.Context
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

// What needs a Context. The keys' own rules are in PushKeyFilesTests:
// there is no Android Keystore here to seal a file with.
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PushFilesTests {
  private val context: Context = RuntimeEnvironment.getApplication()

  @Test
  fun theStoreIsUnderTheNoBackupFiles() {
    PushFiles.store(context).set(PushMirror.STORE_KEY, """{"servers":{}}""")
    assertEquals(
      """{"servers":{}}""",
      File(context.noBackupFilesDir, "push-store/push-mirror.json").readText())
    assertEquals("""{"servers":{}}""", PushFiles.storedValue(context, PushMirror.STORE_KEY))
  }

  @Test
  fun theServiceReadsWhatIsMissingAsNothing() {
    assertNull(PushFiles.storedValue(context, "never-set"))
    assertNull(PushFiles.storedValue(context, "not a key"))
    assertEquals(emptyList<PushReader.Candidate>(), PushFiles.candidates(context))
  }

  @Test
  fun aBuildWithoutFirebaseConfigSaysSo() {
    assertEquals(context.packageName, PushTarget.appId(context))
    assertFalse(PushTarget.configured(context))
  }
}
