package org.getstoop.richtext

import android.graphics.Bitmap
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.Executors
import kotlin.math.max

// A paragraph that shows animated emoji.
internal interface EmojiPlace {
  // One has its first image: its place in the words is left empty from now
  // on, and the image goes over it.
  fun emojiArrived()

  fun emojiMoved()
}

// Where the work is done and what time it is, so the tests can say.
internal interface EmojiRuntime {
  fun now(): Long
  fun after(delay: Long, work: () -> Unit)
  fun decode(work: () -> Unit)
  fun main(work: () -> Unit)
}

internal object AppRuntime : EmojiRuntime {
  private val handler = Handler(Looper.getMainLooper())
  private val decoder = Executors.newSingleThreadExecutor { Thread(it, "stoop-emoji") }

  override fun now() = SystemClock.uptimeMillis()
  override fun after(delay: Long, work: () -> Unit) {
    handler.postDelayed(work, delay)
  }
  override fun decode(work: () -> Unit) = decoder.execute(work)
  override fun main(work: () -> Unit) {
    handler.post(work)
  }
}

// The images that show change on these ticks only, about 30 a second, so
// several changing are one redraw.
internal object EmojiClock {
  const val PERIOD = 33L

  fun tick(due: Long, now: Long): Long = max((due + PERIOD - 1) / PERIOD, now / PERIOD + 1) * PERIOD
}

internal object EmojiLimits {
  // One GIF's frames: about 130 at a message's size. A longer one is
  // decoded a few frames ahead as it plays.
  const val ONE = 2 shl 20

  // All of them: twenty or so different ones, each some forty frames.
  const val ALL = 12 shl 20
  const val AHEAD = 3

  // How long one nobody sees is kept, in milliseconds.
  const val IDLE = 30_000L
}

// The animated emoji in messages, by the key JS gave each
// (api/movingEmoji loads them), as on iOS (MovingEmoji.swift): one player
// each, all on one clock, which stops when none is in sight. Used on the
// main thread only.
internal class MovingEmoji(private val runtime: EmojiRuntime) {
  // The pixels a side each is drawn at.
  private class Place(val sides: Map<String, Int>, var seen: Boolean)

  private val players = HashMap<String, EmojiPlayer>()
  private val places = HashMap<EmojiPlace, Place>()

  // When the clock next ticks; null while it is stopped.
  var ticking: Long? = null
    private set
  private var tidying = false

  // Counts sign-outs: a file being read across one isn't kept.
  private var forgotten = 0

  fun image(key: String): Bitmap? = players[key]?.image

  val bytes get() = players.values.sumOf { it.bytes }

  // Files

  // Read off the main thread; `done` says whether it was one, and kept.
  fun keep(key: String, read: () -> EmojiFile?, done: (Boolean) -> Unit) {
    val round = forgotten
    runtime.decode {
      val file = read()
      runtime.main {
        if (file == null || round != forgotten) {
          done(false)
        } else {
          players[key] = EmojiPlayer(file).also { it.lastSeen = runtime.now() }
          refresh(key)
          tidySoon()
          done(true)
        }
      }
    }
  }

  // Asked before loading one, for a paragraph about to show it.
  fun has(key: String): Boolean {
    val player = players[key] ?: return false
    player.lastSeen = runtime.now()
    return true
  }

  fun forget() {
    forgotten++
    for (player in players.values) player.drop()
    players.clear()
    ticking = null
  }

  // Places

  fun hold(view: EmojiPlace, sides: Map<String, Int>) {
    val before = places[view]
    places[view] = Place(sides, before?.seen ?: false)
    for (key in sides.keys + before?.sides?.keys.orEmpty()) refresh(key)
  }

  fun release(view: EmojiPlace) {
    val place = places.remove(view) ?: return
    for (key in place.sides.keys) refresh(key)
    tidySoon()
  }

  fun see(view: EmojiPlace, seen: Boolean) {
    val place = places[view] ?: return
    if (place.seen == seen) return
    place.seen = seen
    for (key in place.sides.keys) refresh(key)
    if (seen) view.emojiMoved()
  }

  // The size of the largest place in sight one has, null with none.
  private fun largest(key: String): Int? = places.values.filter { it.seen }.mapNotNull { it.sides[key] }.maxOrNull()

  // Plays or stops one, by who sees it now.
  private fun refresh(key: String) {
    val player = players[key] ?: return
    val side = largest(key)
    if (side == null) {
      if (player.playing) {
        player.playing = false
        player.lastSeen = runtime.now()
        tidySoon()
      }
    } else {
      player.playing = true
      if (side > player.side) player.drop()
      if (player.frames is EmojiPlayer.Frames.None) {
        player.side = side
        load(key, player)
      }
    }
    schedule()
  }

  // Frames

  private fun load(key: String, player: EmojiPlayer) {
    val file = player.file
    val side = player.side
    val bytes = file.bytes(side)
    if (bytes > EmojiLimits.ONE || !makeRoom(bytes)) {
      player.frames = EmojiPlayer.Frames.Ahead()
      fill(key, player)
      return
    }
    val loading = EmojiPlayer.Frames.Loading()
    player.frames = loading
    player.bytes = bytes
    runtime.decode {
      val all = ArrayList<Bitmap>()
      for (index in 0 until file.timeline.count) {
        // One that won't decode repeats the one before.
        (file.frame(index, side) ?: all.lastOrNull())?.let(all::add)
      }
      runtime.main {
        if (player.frames === loading) {
          player.frames = EmojiPlayer.Frames.Kept(all)
          arrived(key, player)
        }
      }
    }
  }

  private fun fill(key: String, player: EmojiPlayer) {
    val ahead = player.frames as? EmojiPlayer.Frames.Ahead ?: return
    val file = player.file
    val side = player.side
    while (ahead.ready.size + ahead.asked < EmojiLimits.AHEAD) {
      val index = ahead.next
      ahead.next = (index + 1) % file.timeline.count
      ahead.asked++
      runtime.decode {
        val frame = file.frame(index, side)
        runtime.main {
          val image = frame ?: ahead.ready.lastOrNull()?.image ?: player.image
          if (player.frames === ahead && image != null) {
            ahead.asked--
            ahead.ready.add(EmojiPlayer.Ready(index, image))
            arrived(key, player)
          }
        }
      }
    }
  }

  private fun arrived(key: String, player: EmojiPlayer) {
    val first = player.image == null
    if ((player.playing || first) && player.advance(runtime.now())) {
      fill(key, player)
      if (first) {
        for ((view, place) in places) if (key in place.sides) view.emojiArrived()
      } else {
        moved(setOf(key))
      }
    }
    schedule()
  }

  // Drops the frames nobody sees, the longest unseen first, until there is
  // room; false when those in sight leave none.
  private fun makeRoom(more: Int): Boolean {
    var total = bytes + more
    for (player in players.values.filter { !it.playing && it.bytes > 0 }.sortedBy { it.lastSeen }) {
      if (total <= EmojiLimits.ALL) break
      total -= player.bytes
      player.drop()
    }
    return total <= EmojiLimits.ALL
  }

  // The system is short of memory: no frames are kept, and those in sight
  // go on a few frames ahead until those too are dropped.
  fun easeMemory() {
    for ((key, player) in players) {
      player.drop()
      player.side = largest(key) ?: continue
      player.frames = EmojiPlayer.Frames.Ahead()
      fill(key, player)
    }
  }

  // Frames go once nobody has seen them for a while, and the whole file
  // once no paragraph shows it either.
  private fun tidySoon() {
    if (tidying) return
    tidying = true
    runtime.after(EmojiLimits.IDLE) {
      tidying = false
      val now = runtime.now()
      val unseen = players.filterValues { !it.playing }
      val over = unseen.filterValues { now - it.lastSeen >= EmojiLimits.IDLE }
      for ((key, player) in over) {
        if (places.values.any { key in it.sides }) player.drop() else players.remove(key)
      }
      if (over.size < unseen.size) tidySoon()
    }
  }

  // The clock

  private fun schedule() {
    val now = runtime.now()
    val due = players.values.filter { player ->
      player.playing && when (val frames = player.frames) {
        is EmojiPlayer.Frames.None, is EmojiPlayer.Frames.Loading -> false
        is EmojiPlayer.Frames.Kept -> true
        is EmojiPlayer.Frames.Ahead -> frames.ready.isNotEmpty()
      }
    }.minOfOrNull { it.due }
    if (due == null) {
      ticking = null
      return
    }
    val tick = EmojiClock.tick(due, now)
    if (tick == ticking) return
    ticking = tick
    runtime.after(tick - now) {
      if (ticking == tick) {
        ticking = null
        tick()
      }
    }
  }

  private fun tick() {
    val now = runtime.now()
    val keys = HashSet<String>()
    for ((key, player) in players) {
      if (player.playing && player.advance(now)) {
        keys.add(key)
        fill(key, player)
      }
    }
    if (keys.isNotEmpty()) moved(keys)
    schedule()
  }

  // Each paragraph in sight is told once, whatever changed in it.
  private fun moved(keys: Set<String>) {
    for ((view, place) in places) {
      if (place.seen && place.sides.keys.any { it in keys }) view.emojiMoved()
    }
  }

  companion object {
    val shared = MovingEmoji(AppRuntime)
  }
}
