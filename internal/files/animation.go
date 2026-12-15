package files

import (
	"bytes"
	"cmp"
	"compress/lzw"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/gif"
	"io"
	"slices"

	"golang.org/x/image/draw"
)

// fitAnimation re-encodes an animated GIF of cfg's size and frames,
// keeping its frames, delays and loop count. Unless the policy asks for
// scaling, or the animation already fits within maxDim, it is written
// again as it is, since a frame may paint only part of the canvas and
// means nothing without the frames before it; that is what a link
// preview gets. Scaling plays it onto a canvas as a viewer would show it
// and scales each frame whole (scaleAnimation). The caps on frames and
// pixels keep what scaling holds within maxDecodeMemory
// (TestAnimationCostWithinTheBound).
func fitAnimation(data []byte, cfg image.Config, frames, maxDim int, policy animationPolicy) (fittedImage, error) {
	if frames > maxGIFFrames || frames*cfg.Width*cfg.Height > maxGIFPixels {
		return fittedImage{}, errHugeImage
	}
	animation, err := gif.DecodeAll(bytes.NewReader(data))
	if err != nil {
		return fittedImage{}, errNotAnImage
	}
	width, height := cfg.Width, cfg.Height
	var first image.Image
	if policy.scale {
		width, height = fitWithin(cfg.Width, cfg.Height, maxDim)
		if width != cfg.Width || height != cfg.Height {
			animation, first, err = scaleAnimation(animation, width, height, policy.maxBytes)
			if err != nil {
				return fittedImage{}, err
			}
		} else {
			play(animation, func(_ int, canvas *image.NRGBA) bool {
				first = canvas
				return false
			})
		}
	}
	var out bytes.Buffer
	if err := gif.EncodeAll(capped(&out, policy.maxBytes), animation); err != nil {
		if errors.Is(err, errLongAnimation) {
			return fittedImage{}, err
		}
		return fittedImage{}, fmt.Errorf("encode gif: %w", err)
	}
	return fittedImage{data: out.Bytes(), contentType: "image/gif", width: width, height: height, first: first}, nil
}

// cappedWriter fails with errLongAnimation once more than limit bytes
// have been written, so an encode stops there.
type cappedWriter struct {
	out     io.Writer
	limit   int
	written int
}

func (w *cappedWriter) Write(data []byte) (int, error) {
	w.written += len(data)
	if w.written > w.limit {
		return 0, errLongAnimation
	}
	return w.out.Write(data)
}

// capped is out, or out capped at limit when limit is set.
func capped(out io.Writer, limit int) io.Writer {
	if limit == 0 {
		return out
	}
	return &cappedWriter{out: out, limit: limit}
}

// play draws the frames in turn onto a canvas of the animation's size,
// as a viewer shows them, and hands show each frame's index and the
// canvas before the frame is disposed of. It stops when show returns
// false.
func play(animation *gif.GIF, show func(index int, canvas *image.NRGBA) bool) {
	canvas := image.NewNRGBA(image.Rect(0, 0, animation.Config.Width, animation.Config.Height))
	var saved *image.NRGBA
	for index, frame := range animation.Image {
		disposal := animation.Disposal[index]
		if disposal == gif.DisposalPrevious {
			if saved == nil {
				saved = image.NewNRGBA(canvas.Rect)
			}
			copy(saved.Pix, canvas.Pix)
		}
		draw.Draw(canvas, frame.Bounds(), frame, frame.Bounds().Min, draw.Over)
		if !show(index, canvas) {
			return
		}
		switch disposal {
		case gif.DisposalBackground:
			draw.Draw(canvas, frame.Bounds(), image.Transparent, image.Point{}, draw.Src)
		case gif.DisposalPrevious:
			copy(canvas.Pix, saved.Pix)
		}
	}
}

// scaleAnimation scales every frame of the animation, whole, to
// width×height. Each frame written covers the canvas and is cleared
// before the next, so none depends on another. When every frame draws
// from the animation's global palette, so does every frame written,
// which the encoder then writes once. Otherwise a frame that covers the
// canvas with no transparency keeps its own palette, and any other gets
// the colours of every palette that may still show on the canvas
// (canvasColours), so what earlier frames left keeps its colours. Each
// frame is mapped to the nearest colour, with the answers kept while the
// palette stays the same. It returns the first frame's
// scaled copy too, and stops with errLongAnimation as soon as the frames
// so far would make a GIF over maxBytes (0 is no cap).
func scaleAnimation(animation *gif.GIF, width, height, maxBytes int) (*gif.GIF, image.Image, error) {
	out := &gif.GIF{LoopCount: animation.LoopCount, Config: image.Config{Width: width, Height: height}}
	shared := sharedPalette(animation)
	if shared != nil {
		out.Config.ColorModel = shared
	}
	// One scaler for every frame keeps its weights and its buffer.
	scaler := draw.CatmullRom.NewScaler(width, height, animation.Config.Width, animation.Config.Height)
	scaled := image.NewNRGBA(image.Rect(0, 0, width, height))
	var first *image.NRGBA
	nearest := map[color.NRGBA]uint8{}
	var previous color.Palette
	onCanvas := newCanvasColours()
	size := 0
	var err error
	play(animation, func(index int, canvas *image.NRGBA) bool {
		scaler.Scale(scaled, scaled.Rect, canvas, canvas.Rect, draw.Src, nil)
		if index == 0 {
			first = image.NewNRGBA(scaled.Rect)
			copy(first.Pix, scaled.Pix)
		}
		palette := shared
		if palette == nil {
			source := animation.Image[index]
			whole := source.Bounds() == canvas.Rect && !hasTransparent(source.Palette)
			onCanvas.add(source.Palette, whole)
			if whole {
				palette = withTransparent(opaque(source.Palette))
			} else {
				palette = onCanvas.palette()
			}
			if !slices.Equal(palette, previous) {
				clear(nearest)
				previous = palette
			}
		}
		frame := toPaletted(scaled, palette, nearest)
		if maxBytes > 0 {
			if size += frameBytes(frame, shared == nil); size > maxBytes {
				err = errLongAnimation
				return false
			}
		}
		out.Image = append(out.Image, frame)
		out.Delay = append(out.Delay, animation.Delay[index])
		out.Disposal = append(out.Disposal, gif.DisposalBackground)
		return true
	})
	return out, first, err
}

// sharedPalette is the animation's global palette, with a transparent
// entry first, when every frame's colours are among it; nil otherwise.
func sharedPalette(animation *gif.GIF) color.Palette {
	global, ok := animation.Config.ColorModel.(color.Palette)
	if !ok {
		return nil
	}
	inGlobal := map[color.Color]bool{}
	for _, entry := range global {
		inGlobal[entry] = true
	}
	for _, frame := range animation.Image {
		for _, entry := range opaque(frame.Palette) {
			if !inGlobal[entry] {
				return nil
			}
		}
	}
	return withTransparent(opaque(global))
}

// opaque is the palette's fully opaque entries.
func opaque(palette color.Palette) color.Palette {
	var out color.Palette
	for _, entry := range palette {
		if _, _, _, alpha := entry.RGBA(); alpha == 0xffff {
			out = append(out, entry)
		}
	}
	return out
}

// withTransparent is a palette of a transparent entry and up to 255 of
// colours.
func withTransparent(colours color.Palette) color.Palette {
	return append(color.Palette{color.NRGBA{}}, colours[:min(len(colours), 255)]...)
}

// maxCanvasColours bounds what canvasColours remembers, and so the time
// its palette takes.
const maxCanvasColours = 4096

// canvasColours is the opaque colours of the palettes of the frames
// played so far, newest first: every colour that may still show on the
// canvas. A frame that covers the whole canvas with no transparency
// starts it again.
type canvasColours struct {
	colours []color.NRGBA
	seen    map[color.NRGBA]bool
}

func newCanvasColours() *canvasColours {
	return &canvasColours{seen: map[color.NRGBA]bool{}}
}

func (c *canvasColours) add(palette color.Palette, whole bool) {
	var fresh []color.NRGBA
	if whole {
		clear(c.seen)
		c.colours = nil
	}
	for _, entry := range opaque(palette) {
		colour := color.NRGBAModel.Convert(entry).(color.NRGBA)
		if !c.seen[colour] {
			c.seen[colour] = true
			fresh = append(fresh, colour)
		}
	}
	c.colours = append(fresh, c.colours...)
	for _, dropped := range c.colours[min(len(c.colours), maxCanvasColours):] {
		delete(c.seen, dropped)
	}
	c.colours = c.colours[:min(len(c.colours), maxCanvasColours)]
}

// palette is the colours, a transparent entry first, cut down to 255 by
// medianCut when there are more.
func (c *canvasColours) palette() color.Palette {
	colours := c.colours
	if len(colours) > 255 {
		colours = medianCut(colours, 255)
	}
	palette := color.Palette{color.NRGBA{}}
	for _, colour := range colours {
		palette = append(palette, colour)
	}
	return palette
}

// medianCut cuts colours into at most count boxes, each time halving
// the box widest in one channel at its median, and gives each box's
// mean.
func medianCut(colours []color.NRGBA, count int) []color.NRGBA {
	boxes := []colourBox{newColourBox(slices.Clone(colours))}
	for len(boxes) < count {
		widest := -1
		for index, box := range boxes {
			if box.span > 0 && (widest < 0 || box.span > boxes[widest].span) {
				widest = index
			}
		}
		if widest < 0 {
			break
		}
		box := boxes[widest]
		slices.SortFunc(box.colours, func(left, right color.NRGBA) int {
			return cmp.Compare(channelOf(left, box.channel), channelOf(right, box.channel))
		})
		half := len(box.colours) / 2
		boxes[widest] = newColourBox(box.colours[:half])
		boxes = append(boxes, newColourBox(box.colours[half:]))
	}
	out := make([]color.NRGBA, len(boxes))
	for index, box := range boxes {
		var red, green, blue int
		for _, colour := range box.colours {
			red, green, blue = red+int(colour.R), green+int(colour.G), blue+int(colour.B)
		}
		size := len(box.colours)
		out[index] = color.NRGBA{R: uint8(red / size), G: uint8(green / size), B: uint8(blue / size), A: 0xff}
	}
	return out
}

// colourBox is some colours and the channel they are widest in, with its
// span.
type colourBox struct {
	colours       []color.NRGBA
	channel, span int
}

func newColourBox(colours []color.NRGBA) colourBox {
	box := colourBox{colours: colours}
	for channel := range 3 {
		low, high := 255, 0
		for _, colour := range colours {
			value := channelOf(colour, channel)
			low, high = min(low, value), max(high, value)
		}
		if high-low > box.span {
			box.channel, box.span = channel, high-low
		}
	}
	return box
}

func channelOf(colour color.NRGBA, channel int) int {
	return int([3]uint8{colour.R, colour.G, colour.B}[channel])
}

// hasTransparent reports whether a palette has an entry that is not
// fully opaque.
func hasTransparent(palette color.Palette) bool {
	return len(opaque(palette)) < len(palette)
}

// toPaletted maps img onto a palette whose first entry is transparent:
// that entry for every pixel less than half opaque, and the nearest of
// the rest otherwise. nearest keeps the answers for this palette.
func toPaletted(img *image.NRGBA, palette color.Palette, nearest map[color.NRGBA]uint8) *image.Paletted {
	out := image.NewPaletted(img.Rect, palette)
	choices := palette[1:]
	if len(choices) == 0 {
		return out
	}
	for row := img.Rect.Min.Y; row < img.Rect.Max.Y; row++ {
		for column := img.Rect.Min.X; column < img.Rect.Max.X; column++ {
			pixel := img.NRGBAAt(column, row)
			if pixel.A < 0x80 {
				continue
			}
			pixel.A = 0xff
			index, ok := nearest[pixel]
			if !ok {
				index = uint8(choices.Index(pixel) + 1)
				nearest[pixel] = index
			}
			out.SetColorIndex(column, row, index)
		}
	}
	return out
}

// frameBytes is about what the encoder writes for a frame: its pixels
// compressed as a GIF compresses them, and its own colour table when it
// has one. It runs a little under, which the final encode's cap meets.
func frameBytes(frame *image.Paletted, ownTable bool) int {
	litWidth := 2
	for 1<<litWidth < len(frame.Palette) {
		litWidth++
	}
	var counter byteCounter
	compressor := lzw.NewWriter(&counter, lzw.LSB, litWidth)
	_, _ = compressor.Write(frame.Pix)
	_ = compressor.Close()
	size := int(counter)
	if ownTable {
		size += 3 * len(frame.Palette)
	}
	return size
}

type byteCounter int

func (c *byteCounter) Write(data []byte) (int, error) {
	*c += byteCounter(len(data))
	return len(data), nil
}
