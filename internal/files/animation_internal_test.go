package files

import (
	"bytes"
	"image"
	"image/color"
	"image/gif"
	"runtime"
	"testing"
)

// gradientAnimation is frames full frames of width×height, each a
// gradient shifted along, on a 256-colour palette.
func gradientAnimation(t *testing.T, width, height, frames int) []byte {
	t.Helper()
	palette := make(color.Palette, 256)
	for i := range palette {
		palette[i] = color.RGBA{R: uint8(i), G: uint8(i / 2), B: uint8(255 - i), A: 255}
	}
	animation := &gif.GIF{}
	for frame := range frames {
		img := image.NewPaletted(image.Rect(0, 0, width, height), palette)
		for row := range height {
			for column := range width {
				img.SetColorIndex(column, row, uint8((column+row+frame*8)%256))
			}
		}
		animation.Image = append(animation.Image, img)
		animation.Delay = append(animation.Delay, 4)
	}
	var out bytes.Buffer
	if err := gif.EncodeAll(&out, animation); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

// animationCost is an upper bound on what scaling an animation
// allocates, with the GIF encoder's own state within the slack.
func TestAnimationCostCoversTheScaling(t *testing.T) {
	data := gradientAnimation(t, 600, 400, 20)
	_, cfg, err := sniffImage(data)
	if err != nil {
		t.Fatal(err)
	}
	width, height := fitWithin(cfg.Width, cfg.Height, EmojiSize)
	runtime.GC()
	var before, after runtime.MemStats
	runtime.ReadMemStats(&before)
	if _, err := processImageFit(data, EmojiSize); err != nil {
		t.Fatal(err)
	}
	runtime.ReadMemStats(&after)
	allocated := int64(after.TotalAlloc - before.TotalAlloc)
	if cost := animationCost(cfg, 20, width, height); allocated > cost+fitSlack {
		t.Errorf("allocated %d bytes, animationCost %d", allocated, cost)
	}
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
// it: at the largest every shape they admit may take, for an emoji and
// for a link preview, it holds no more than maxDecodeMemory.
func TestAnimationCostWithinTheBound(t *testing.T) {
	for _, maxDim := range []int{EmojiSize, LinkPreviewMaxDim} {
		for width := 64; width <= 4096; width += 64 {
			for height := 64; height <= 4096; height += 64 {
				if width*height > maxImagePixels {
					continue
				}
				frames := min(maxGIFFrames, maxGIFPixels/(width*height))
				if frames < 2 {
					continue
				}
				fitWidth, fitHeight := fitWithin(width, height, maxDim)
				cfg := image.Config{Width: width, Height: height}
				if cost := animationCost(cfg, frames, fitWidth, fitHeight); cost > maxDecodeMemory {
					t.Errorf("%d frames of %d×%d to fit %d: %d bytes, over %d", frames, width, height, maxDim, cost, maxDecodeMemory)
				}
			}
		}
	}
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
