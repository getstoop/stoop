package org.getstoop.richtext

import android.graphics.Bitmap
import android.graphics.drawable.Drawable
import com.bumptech.glide.gifdecoder.GifDecoder
import com.bumptech.glide.gifdecoder.GifHeaderParser
import com.bumptech.glide.gifdecoder.StandardGifDecoder
import com.bumptech.glide.load.resource.gif.GifDrawable
import java.nio.ByteBuffer

// An animated emoji's GIF, decoded by Glide, which expo-image brings. Its
// frames are asked for in order, each drawn over the one before.
internal class EmojiGif private constructor(private val decoder: StandardGifDecoder, delays: List<Int>) : EmojiFile {
  override val timeline = EmojiTimeline(delays)
  override val width = decoder.width
  override val height = decoder.height

  override fun frame(index: Int, side: Int): Bitmap? {
    if (index == 0) decoder.resetFrameIndex()
    decoder.advance()
    val whole = decoder.nextFrame ?: return null
    val (wide, high) = pixels(side)
    return Bitmap.createScaledBitmap(whole, wide, high, true).also { if (it !== whole) whole.recycle() }
  }

  companion object {
    // Null for anything but an animation that can be drawn: expo-image's
    // drawable for a GIF still holds its file, which is all that is taken
    // from it.
    fun read(image: Drawable): EmojiGif? = (image as? GifDrawable)?.let { read(it.buffer) }

    fun read(file: ByteBuffer): EmojiGif? {
      val header = GifHeaderParser().setData(file).parseHeader()
      if (header.status != GifDecoder.STATUS_OK || header.numFrames < 2) return null
      val decoder = StandardGifDecoder(Memory, header, file)
      return EmojiGif(decoder, List(decoder.frameCount, decoder::getDelay))
    }
  }

  // Plain allocations: a file's few working buffers live as long as it.
  private object Memory : GifDecoder.BitmapProvider {
    override fun obtain(width: Int, height: Int, config: Bitmap.Config): Bitmap =
      Bitmap.createBitmap(width, height, config)
    override fun release(bitmap: Bitmap) = bitmap.recycle()
    override fun obtainByteArray(size: Int) = ByteArray(size)
    override fun release(bytes: ByteArray) {}
    override fun obtainIntArray(size: Int) = IntArray(size)
    override fun release(array: IntArray) {}
  }
}
