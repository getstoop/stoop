package files

import (
	"bytes"
	"fmt"
	"image"
	"image/color"
	"image/gif"

	"golang.org/x/image/draw"
)

// fitAnimation re-encodes an animated GIF of cfg's size and frames,
// keeping its frames, delays and loop count. One that fits within maxDim
// is written again as it is, since a frame may paint only part of the
// canvas and means nothing without the frames before it. A larger one is
// played onto a canvas as a viewer would show it, and each frame scaled
// whole and mapped back onto its own colours. The caps on frames and
// pixels keep what scaling holds within maxDecodeMemory
// (TestAnimationCostWithinTheBound).
func fitAnimation(data []byte, cfg image.Config, frames, maxDim int) (fittedImage, error) {
	if frames > maxGIFFrames || frames*cfg.Width*cfg.Height > maxGIFPixels {
		return fittedImage{}, errHugeImage
	}
	width, height := fitWithin(cfg.Width, cfg.Height, maxDim)
	scale := width != cfg.Width || height != cfg.Height
	animation, err := gif.DecodeAll(bytes.NewReader(data))
	if err != nil {
		return fittedImage{}, errNotAnImage
	}
	var first image.Image
	if scale {
		animation, first = scaleAnimation(animation, width, height)
	} else {
		play(animation, func(_ int, canvas *image.NRGBA) bool {
			first = canvas
			return false
		})
	}
	var out bytes.Buffer
	if err := gif.EncodeAll(&out, animation); err != nil {
		return fittedImage{}, fmt.Errorf("encode gif: %w", err)
	}
	return fittedImage{data: out.Bytes(), contentType: "image/gif", width: width, height: height, first: first}, nil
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
// before the next, so none depends on another. It returns the first
// frame's scaled copy too.
func scaleAnimation(animation *gif.GIF, width, height int) (*gif.GIF, image.Image) {
	out := &gif.GIF{LoopCount: animation.LoopCount, Config: image.Config{Width: width, Height: height}}
	scaled := image.NewNRGBA(image.Rect(0, 0, width, height))
	// One scaler for every frame keeps its weights and its buffer.
	scaler := draw.CatmullRom.NewScaler(width, height, animation.Config.Width, animation.Config.Height)
	var first *image.NRGBA
	nearest := map[color.NRGBA]uint8{}
	play(animation, func(index int, canvas *image.NRGBA) bool {
		scaler.Scale(scaled, scaled.Rect, canvas, canvas.Rect, draw.Src, nil)
		if index == 0 {
			first = image.NewNRGBA(scaled.Rect)
			copy(first.Pix, scaled.Pix)
		}
		clear(nearest)
		out.Image = append(out.Image, toPaletted(scaled, animation.Image[index].Palette, nearest))
		out.Delay = append(out.Delay, animation.Delay[index])
		out.Disposal = append(out.Disposal, gif.DisposalBackground)
		return true
	})
	return out, first
}

// toPaletted maps img onto the opaque colours of a source frame's
// palette, the nearest of them, with a transparent entry for every pixel
// less than half opaque. nearest is an empty map it keeps the answers
// in.
func toPaletted(img *image.NRGBA, source color.Palette, nearest map[color.NRGBA]uint8) *image.Paletted {
	palette := color.Palette{color.NRGBA{}}
	for _, entry := range source {
		if _, _, _, alpha := entry.RGBA(); alpha == 0xffff && len(palette) < 256 {
			palette = append(palette, entry)
		}
	}
	out := image.NewPaletted(img.Rect, palette)
	opaque := palette[1:]
	if len(opaque) == 0 {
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
				index = uint8(opaque.Index(pixel) + 1)
				nearest[pixel] = index
			}
			out.SetColorIndex(column, row, index)
		}
	}
	return out
}
