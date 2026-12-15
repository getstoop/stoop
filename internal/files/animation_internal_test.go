package files

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/gif"
	"math/rand/v2"
	"os"
	"os/exec"
	"runtime"
	"runtime/metrics"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// encodeAnimation writes frames over a width×height screen; global, when
// set, is the screen's palette and frames without their own use it.
func encodeAnimation(tb testing.TB, width, height int, global color.Palette, frames ...*image.Paletted) []byte {
	tb.Helper()
	animation := &gif.GIF{Image: frames, Config: image.Config{ColorModel: global, Width: width, Height: height}}
	for range frames {
		animation.Delay = append(animation.Delay, 4)
		animation.Disposal = append(animation.Disposal, gif.DisposalNone)
	}
	var out bytes.Buffer
	if err := gif.EncodeAll(&out, animation); err != nil {
		tb.Fatal(err)
	}
	return out.Bytes()
}

// wide256 is 256 colours, one global palette.
func wide256() color.Palette {
	palette := make(color.Palette, 256)
	for i := range palette {
		palette[i] = color.RGBA{R: uint8(i), G: uint8(i * 3), B: uint8(255 - i), A: 255}
	}
	return palette
}

func noiseFrame(rect image.Rectangle, palette color.Palette, seed uint64) *image.Paletted {
	frame := image.NewPaletted(rect, palette)
	random := rand.New(rand.NewPCG(seed, 7))
	for i := range frame.Pix {
		frame.Pix[i] = uint8(random.IntN(len(palette)))
	}
	return frame
}

// deltaAnimation is the hostile shape: one noisy frame over the whole
// screen, then frames of one pixel each, small on the wire and whole
// frames once scaled.
func deltaAnimation(tb testing.TB, width, height, frames int) []byte {
	tb.Helper()
	palette := wide256()
	images := []*image.Paletted{noiseFrame(image.Rect(0, 0, width, height), palette, 1)}
	for frame := 1; frame < frames; frame++ {
		images = append(images, noiseFrame(image.Rect(0, 0, 1, 1), palette, uint64(frame)))
	}
	return encodeAnimation(tb, width, height, palette, images...)
}

// newColourAnimation is one noisy frame over the whole screen, then
// frames of one pixel each with a palette of one new colour.
func newColourAnimation(tb testing.TB, width, height, frames int) []byte {
	tb.Helper()
	images := []*image.Paletted{noiseFrame(image.Rect(0, 0, width, height), wide256(), 1)}
	for frame := 1; frame < frames; frame++ {
		palette := color.Palette{color.RGBA{R: uint8(frame), G: uint8(frame >> 8), B: 99, A: 255}}
		images = append(images, image.NewPaletted(image.Rect(0, 0, 1, 1), palette))
	}
	return encodeAnimation(tb, width, height, nil, images...)
}

// noiseAnimation is frames of noise over the whole screen.
func noiseAnimation(tb testing.TB, width, height, frames int) []byte {
	tb.Helper()
	palette := wide256()
	var images []*image.Paletted
	for frame := range frames {
		images = append(images, noiseFrame(image.Rect(0, 0, width, height), palette, uint64(frame)))
	}
	return encodeAnimation(tb, width, height, palette, images...)
}

// gradientAnimation is frames full frames of width×height, each a
// gradient shifted along, sharing one palette.
func gradientAnimation(tb testing.TB, width, height, frames int) []byte {
	tb.Helper()
	palette := wide256()
	var images []*image.Paletted
	for frame := range frames {
		img := image.NewPaletted(image.Rect(0, 0, width, height), palette)
		for row := range height {
			for column := range width {
				img.SetColorIndex(column, row, uint8((column+row+frame*8)%256))
			}
		}
		images = append(images, img)
	}
	return encodeAnimation(tb, width, height, palette, images...)
}

// A link preview's animation is written again at its own size, however
// large, frame for frame: the hostile delta shape stays as small as it
// came.
func TestPreviewAnimationKeepsItsSize(t *testing.T) {
	data := deltaAnimation(t, 481, 435, 500)
	start := time.Now()
	fitted, err := processImageFit(data, LinkPreviewMaxDim, keepAnimations)
	if err != nil {
		t.Fatal(err)
	}
	if fitted.width != 481 || fitted.height != 435 || fitted.first != nil {
		t.Errorf("preview %d×%d (first %v), want 481×435 and no first frame", fitted.width, fitted.height, fitted.first != nil)
	}
	if len(fitted.data) > 2*len(data) {
		t.Errorf("preview grew from %d to %d bytes", len(data), len(fitted.data))
	}
	if took := time.Since(start); took > 5*time.Second {
		t.Errorf("preview took %v", took)
	}
}

// An emoji stops as soon as its frames would pass the cap, before most
// of them are scaled.
func TestEmojiAnimationStopsAtTheCap(t *testing.T) {
	for name, data := range map[string][]byte{
		"delta frames":      deltaAnimation(t, 481, 435, 500),
		"noise every frame": noiseAnimation(t, 457, 457, 40),
		"a new colour each": newColourAnimation(t, 457, 457, 500),
	} {
		start := time.Now()
		_, err := processImageFit(data, EmojiSize, emojiAnimations)
		if !errors.Is(err, errLongAnimation) {
			t.Errorf("%s: %v, want errLongAnimation", name, err)
		}
		if took := time.Since(start); took > 2*time.Second {
			t.Errorf("%s took %v", name, took)
		}
	}
}

// A frame with its own palette that covers part of the canvas leaves the
// rest in the colours earlier frames gave it, and so does a one-pixel
// transparent frame that only holds the picture.
func TestScaledFramesKeepTheCanvasColours(t *testing.T) {
	red, blue, black := color.RGBA{R: 255, A: 255}, color.RGBA{B: 255, A: 255}, color.RGBA{A: 255}
	background := image.NewPaletted(image.Rect(0, 0, 256, 256), color.Palette{red})
	patch := image.NewPaletted(image.Rect(0, 0, 64, 64), color.Palette{blue, black})
	hold := image.NewPaletted(image.Rect(0, 0, 1, 1), color.Palette{color.RGBA{}, color.RGBA{G: 255, A: 255}})
	data := encodeAnimation(t, 256, 256, nil, background, patch, hold)

	fitted, err := processImageFit(data, EmojiSize, emojiAnimations)
	if err != nil {
		t.Fatal(err)
	}
	animation, err := gif.DecodeAll(bytes.NewReader(fitted.data))
	if err != nil {
		t.Fatal(err)
	}
	if len(animation.Image) != 3 {
		t.Fatalf("%d frames", len(animation.Image))
	}
	for index, want := range []struct{ patch, rest color.RGBA }{{red, red}, {blue, red}, {blue, red}} {
		frame := animation.Image[index]
		if got := color.RGBAModel.Convert(frame.At(8, 8)); got != want.patch {
			t.Errorf("frame %d patch = %v, want %v", index, got, want.patch)
		}
		if got := color.RGBAModel.Convert(frame.At(100, 100)); got != want.rest {
			t.Errorf("frame %d rest = %v, want %v", index, got, want.rest)
		}
	}
}

// Frames that share the global palette are written with it, so the
// colour table is written once and not per frame.
func TestScaledFramesShareTheGlobalPalette(t *testing.T) {
	fitted, err := processImageFit(gradientAnimation(t, 256, 256, 30), EmojiSize, emojiAnimations)
	if err != nil {
		t.Fatal(err)
	}
	animation, err := gif.DecodeAll(bytes.NewReader(fitted.data))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := animation.Config.ColorModel.(color.Palette); !ok || len(animation.Image) != 30 {
		t.Fatalf("global palette %v, %d frames", ok, len(animation.Image))
	}
	if tables := localColourTables(t, fitted.data); tables != 0 {
		t.Errorf("%d frames carry their own colour table", tables)
	}
}

// localColourTables counts the frames of a GIF that carry a colour table
// of their own, walking its blocks as gifFrames does.
func localColourTables(t *testing.T, data []byte) int {
	t.Helper()
	tableSize := func(packed byte) int {
		if packed&0x80 == 0 {
			return 0
		}
		return 3 << ((packed & 7) + 1)
	}
	at := 13 + tableSize(data[10])
	skipSubBlocks := func() {
		for data[at] != 0 {
			at += int(data[at]) + 1
		}
		at++
	}
	tables := 0
	for data[at] != 0x3B {
		switch data[at] {
		case 0x21:
			at += 2
			skipSubBlocks()
		case 0x2C:
			if tableSize(data[at+9]) > 0 {
				tables++
			}
			at += 10 + tableSize(data[at+9]) + 1
			skipSubBlocks()
		default:
			t.Fatalf("unexpected block %x", data[at])
		}
	}
	return tables
}

// animationCost is what scaling an animation holds: its decoded frames
// at a byte a pixel, the canvas and the copy a frame disposed to
// "previous" restores, the scaler's buffer (as fitCost reckons it), and
// the scaled frame, the first frame's copy and the frames written.
func animationCost(cfg image.Config, frames, width, height int) int64 {
	screen := int64(cfg.Width) * int64(cfg.Height)
	decoded := int64(frames) * screen
	canvas := screen * 4 * 2
	scaler := int64(width) * int64(cfg.Height) * 32
	written := int64(width) * int64(height) * (4*2 + int64(frames))
	return decoded + canvas + scaler + written
}

// The caps on an animation's frames and pixels are what bound scaling
// it: at the largest every shape they admit may take, for an emoji, it
// holds no more than maxDecodeMemory.
func TestAnimationCostWithinTheBound(t *testing.T) {
	for width := 64; width <= 4096; width += 64 {
		for height := 64; height <= 4096; height += 64 {
			if width*height > maxImagePixels {
				continue
			}
			frames := min(maxGIFFrames, maxGIFPixels/(width*height))
			if frames < 2 {
				continue
			}
			fitWidth, fitHeight := fitWithin(width, height, EmojiSize)
			cfg := image.Config{Width: width, Height: height}
			if cost := animationCost(cfg, frames, fitWidth, fitHeight); cost > maxDecodeMemory {
				t.Errorf("%d frames of %d×%d: %d bytes, over %d", frames, width, height, cost, maxDecodeMemory)
			}
		}
	}
}

// peakCases are the animations whose peak heap is measured, each in a
// process of its own so no other test's allocations count. The cost of
// each is far above peakSlack, which a small animation's would not be.
var peakCases = map[string]func(testing.TB) []byte{
	"delta":       func(t testing.TB) []byte { return deltaAnimation(t, 481, 435, 500) },
	"many frames": func(t testing.TB) []byte { return gradientAnimation(t, 300, 300, 400) },
}

// peakSlack is the garbage a sample may catch before the collector gets
// to it, which on a busy machine is several megabytes.
const peakSlack = 16 << 20

const peakEnv = "STOOP_ANIMATION_PEAK_CASE"

// The heap an emoji's animation reaches, output included, stays within
// animationCost. Each case runs in a child process of this test binary
// that samples its own heap while it works.
func TestAnimationPeakWithinItsCost(t *testing.T) {
	if name := os.Getenv(peakEnv); name != "" {
		fmt.Printf("peak=%d\n", measurePeak(t, peakCases[name](t)))
		return
	}
	for name, build := range peakCases {
		data := build(t)
		_, cfg, err := sniffImage(data)
		if err != nil {
			t.Fatal(err)
		}
		frames, err := gifFrames(data)
		if err != nil {
			t.Fatal(err)
		}
		width, height := fitWithin(cfg.Width, cfg.Height, EmojiSize)
		cmd := exec.Command(os.Args[0], "-test.run=^TestAnimationPeakWithinItsCost$")
		cmd.Env = append(os.Environ(), peakEnv+"="+name, "GOGC=10")
		output, err := cmd.CombinedOutput()
		if err != nil {
			t.Fatalf("%s: %v\n%s", name, err, output)
		}
		_, after, _ := strings.Cut(string(output), "peak=")
		peak, err := strconv.ParseInt(strings.Fields(after)[0], 10, 64)
		if err != nil {
			t.Fatalf("%s: %s", name, output)
		}
		cost := animationCost(cfg, frames, width, height)
		t.Logf("%s: peak heap %d bytes, animationCost %d", name, peak, cost)
		if peak > cost+peakSlack {
			t.Errorf("%s: peak heap %d bytes, animationCost %d", name, peak, cost)
		}
	}
}

// measurePeak processes data as an emoji while sampling the live heap,
// and returns the most it rose above where it started.
func measurePeak(t *testing.T, data []byte) int64 {
	sample := []metrics.Sample{{Name: "/memory/classes/heap/objects:bytes"}}
	read := func() int64 {
		metrics.Read(sample)
		return int64(sample[0].Value.Uint64())
	}
	runtime.GC()
	base := read()
	var peak atomic.Int64
	done := make(chan struct{})
	go func() {
		for {
			select {
			case <-done:
				return
			default:
				if now := read() - base; now > peak.Load() {
					peak.Store(now)
				}
				time.Sleep(200 * time.Microsecond)
			}
		}
	}()
	if _, err := processImageFit(data, EmojiSize, emojiAnimations); err != nil && !errors.Is(err, errLongAnimation) {
		t.Fatal(err)
	}
	close(done)
	return peak.Load()
}

// A frame disposed to "previous" puts the canvas back as it was before
// it, as a viewer does.
func TestPlayHonoursDisposal(t *testing.T) {
	red, blue := color.RGBA{R: 255, A: 255}, color.RGBA{B: 255, A: 255}
	palette := color.Palette{color.RGBA{}, red, blue}
	whole := image.NewPaletted(image.Rect(0, 0, 4, 4), palette)
	for i := range whole.Pix {
		whole.Pix[i] = 1
	}
	corner := image.NewPaletted(image.Rect(0, 0, 2, 2), palette)
	for i := range corner.Pix {
		corner.Pix[i] = 2
	}
	animation := &gif.GIF{
		Image:    []*image.Paletted{whole, corner, image.NewPaletted(image.Rect(3, 3, 4, 4), palette)},
		Delay:    []int{0, 0, 0},
		Disposal: []byte{gif.DisposalNone, gif.DisposalPrevious, gif.DisposalNone},
		Config:   image.Config{Width: 4, Height: 4},
	}
	var seen []color.Color
	play(animation, func(_ int, canvas *image.NRGBA) bool {
		seen = append(seen, color.RGBAModel.Convert(canvas.At(0, 0)))
		return true
	})
	if len(seen) != 3 || seen[0] != red || seen[1] != blue || seen[2] != red {
		t.Errorf("top left through the frames = %v, want red, blue, red", seen)
	}
}
