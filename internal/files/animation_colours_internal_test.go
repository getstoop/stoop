package files

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/gif"
	"math"
	"testing"

	xdraw "golang.org/x/image/draw"
)

// field is a many-coloured picture, shifted by phase.
func field(width, height int, phase float64) *image.NRGBA {
	img := image.NewNRGBA(image.Rect(0, 0, width, height))
	for row := range height {
		for column := range width {
			across, down := float64(column), float64(row)
			img.SetNRGBA(column, row, color.NRGBA{
				R: uint8(128 + 127*math.Sin(across/17+phase)),
				G: uint8(128 + 127*math.Sin(down/13+2*phase)),
				B: uint8(128 + 127*math.Sin((across+down)/23+3*phase)),
				A: 255,
			})
		}
	}
	return img
}

// framed is the part of picture within rect as a frame with a palette
// of its own: 256 of its colours, sampled across it.
func framed(picture *image.NRGBA, rect image.Rectangle) *image.Paletted {
	palette := make(color.Palette, 0, 256)
	for i := range 256 {
		palette = append(palette, picture.At(rect.Min.X+(i%16)*rect.Dx()/16, rect.Min.Y+(i/16)*rect.Dy()/16))
	}
	frame := image.NewPaletted(rect, palette)
	draw.Draw(frame, rect, picture, rect.Min, draw.Src)
	return frame
}

// averageError is the mean of |ΔR|+|ΔG|+|ΔB| over the pixels opaque in
// want.
func averageError(got image.Image, want *image.NRGBA) float64 {
	var total, count float64
	for row := want.Rect.Min.Y; row < want.Rect.Max.Y; row++ {
		for column := want.Rect.Min.X; column < want.Rect.Max.X; column++ {
			expected := want.NRGBAAt(column, row)
			if expected.A < 0x80 {
				continue
			}
			actual := color.NRGBAModel.Convert(got.At(column, row)).(color.NRGBA)
			total += math.Abs(float64(actual.R)-float64(expected.R)) +
				math.Abs(float64(actual.G)-float64(expected.G)) +
				math.Abs(float64(actual.B)-float64(expected.B))
			count++
		}
	}
	return total / count
}

// Full frames with palettes of their own, a partial frame with another,
// and a one-pixel transparent frame that holds the picture: each frame
// written stays close to the true scaled picture. (Taking the commonest
// colours of each scaled frame instead came to 37 to 50.)
func TestScaledFramesKeepTheirColours(t *testing.T) {
	const width, height = 320, 240
	screen := image.Rect(0, 0, width, height)
	patch := image.Rect(80, 60, 240, 180)
	hold := image.NewPaletted(image.Rect(0, 0, 1, 1), color.Palette{color.RGBA{}, color.RGBA{G: 255, A: 255}})
	source := &gif.GIF{
		Image: []*image.Paletted{
			framed(field(width, height, 0), screen),
			framed(field(width, height, 1), screen),
			framed(field(width, height, 4), patch),
			hold,
		},
		Delay:    []int{4, 4, 4, 4},
		Disposal: []byte{gif.DisposalNone, gif.DisposalNone, gif.DisposalNone, gif.DisposalNone},
		Config:   image.Config{Width: width, Height: height},
	}
	var data bytes.Buffer
	if err := gif.EncodeAll(&data, source); err != nil {
		t.Fatal(err)
	}
	fitted, err := processImageFit(data.Bytes(), EmojiSize, emojiAnimations)
	if err != nil {
		t.Fatal(err)
	}
	written, err := gif.DecodeAll(bytes.NewReader(fitted.data))
	if err != nil {
		t.Fatal(err)
	}
	decoded, err := gif.DecodeAll(bytes.NewReader(data.Bytes()))
	if err != nil {
		t.Fatal(err)
	}
	truth := image.NewNRGBA(image.Rect(0, 0, fitted.width, fitted.height))
	play(decoded, func(index int, canvas *image.NRGBA) bool {
		xdraw.CatmullRom.Scale(truth, truth.Rect, canvas, canvas.Rect, xdraw.Src, nil)
		// A whole frame keeps its own palette; the others share 255
		// colours between the palettes on the canvas.
		limit := 15.0
		if index >= 2 {
			limit = 25
		}
		got := averageError(written.Image[index], truth)
		t.Logf("frame %d: average error %.1f", index, got)
		if got > limit {
			t.Errorf("frame %d: average error %.1f per pixel, want at most %.0f", index, got, limit)
		}
		return true
	})
}
