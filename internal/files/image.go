package files

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	_ "image/jpeg" // registers the JPEG decoder
	"image/png"
	"net/http"

	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp" // registers the WebP decoder (decode only; output is PNG)
)

const (
	// MaxImageBytes caps what an avatar or icon upload may send.
	MaxImageBytes = 2 << 20
	// maxImagePixels bounds the decoded bitmap (a 2 MB PNG can claim
	// almost any dimensions). 4096² RGBA is 64 MiB.
	maxImagePixels = 4096 * 4096

	AvatarSize    = 256
	SpaceIconSize = 512
)

var (
	// errLongAnimation: the animation's GIF passed animationPolicy.maxBytes.
	errLongAnimation = errors.New("animation is too long once re-encoded")
	errTooLarge      = fmt.Errorf("image must be %d MB or smaller", MaxImageBytes>>20)
	errNotAnImage    = errors.New("not a supported image (PNG, JPEG, GIF, or WebP)")
	errHugeImage     = errors.New("image dimensions are too large")
	errEmptyUpload   = errors.New("no image data")
	errAnimatedWebP  = errors.New("animated WebP is not supported; a still image or a GIF works")
)

// rasterTypes are the image types accepted as uploads (by sniffing) and
// the only content types the download handler will render inline.
var rasterTypes = map[string]bool{
	"image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true,
}

// sniffImage decides the content type from the bytes — the client's type
// and filename are never consulted — and bounds the decode.
func sniffImage(data []byte) (contentType string, cfg image.Config, err error) {
	if len(data) == 0 {
		return "", image.Config{}, errEmptyUpload
	}
	contentType = http.DetectContentType(data)
	if !rasterTypes[contentType] {
		return "", image.Config{}, errNotAnImage
	}
	cfg, _, err = image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		return "", image.Config{}, errNotAnImage
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width*cfg.Height > maxImagePixels {
		return "", image.Config{}, errHugeImage
	}
	return contentType, cfg, nil
}

// validateImage is what an avatar or icon upload refuses in the request:
// the byte cap, what sniffImage refuses, an animated WebP, which passes
// the sniff but the decoder will not read, and an image whose decode and
// scaling to size×size would hold more than maxDecodeMemory. It returns
// the sniffed type.
func validateImage(data []byte, size int) (string, error) {
	header, err := checkImage(data, size)
	return header.contentType, err
}

// checkImage is validateImage, returning the header it read, whose
// orientation the job's re-encode turns by.
func checkImage(data []byte, size int) (imageHeader, error) {
	if len(data) > MaxImageBytes {
		return imageHeader{}, errTooLarge
	}
	contentType, cfg, err := sniffImage(data)
	if err != nil {
		return imageHeader{}, err
	}
	if contentType == "image/webp" && webpAnimated(data) {
		return imageHeader{}, errAnimatedWebP
	}
	// The scaler reads the centre square, as many rows as the shorter side.
	header, ok := boundedHeader(data, contentType, cfg, min(cfg.Width, cfg.Height), size, size)
	if !ok {
		return imageHeader{}, errHugeImage
	}
	return header, nil
}

// boundedHeader reads data's header (readImageHeader) and reports
// whether decoding it and scaling sourceRows of it to width×height stays
// within maxDecodeMemory, as fitCost reckons it.
func boundedHeader(data []byte, contentType string, cfg image.Config, sourceRows, width, height int) (imageHeader, bool) {
	header, err := readImageHeader(bytes.NewReader(data), contentType, cfg)
	return header, err == nil && fitCost(header, sourceRows, width, height) <= maxDecodeMemory
}

// fitCost is decodeCost plus what scaling sourceRows of the decode to
// width×height allocates: the scaler's buffer (eight float64s per
// destination column per source row), the result, and its turned copy
// when the EXIF orientation asks for one.
func fitCost(header imageHeader, sourceRows, width, height int) int64 {
	scaler := int64(width) * int64(sourceRows) * 32
	result := int64(width) * int64(height) * 4
	if header.orientation >= 2 && header.orientation <= 8 {
		result *= 2
	}
	return decodeCost(header) + scaler + result
}

// webpAnimated reports whether a WebP's VP8X header has its animation
// flag set. The flags byte follows the RIFF header and the chunk's id
// and size.
func webpAnimated(data []byte) bool {
	const flagsOffset = 20
	const animationBit = 0x02
	return len(data) > flagsOffset && string(data[12:16]) == "VP8X" && data[flagsOffset]&animationBit != 0
}

// normaliseImage decodes a validated image, centre-crops it to a
// square, scales it to size×size and turns it as its EXIF orientation
// (from the header checkImage read) says, re-encoded as PNG. The decode
// drops any metadata (EXIF, ICC, comments) the original carried; an
// animated GIF keeps its first frame. The centre square of the turned
// picture is the turned centre square, to within the pixel the centre
// rounds by, so cropping first is the same.
func normaliseImage(data []byte, orientation, size int) ([]byte, error) {
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, errNotAnImage
	}
	bounds := src.Bounds()
	side := min(bounds.Dx(), bounds.Dy())
	crop := image.Rect(0, 0, side, side).Add(image.Pt(
		bounds.Min.X+(bounds.Dx()-side)/2, bounds.Min.Y+(bounds.Dy()-side)/2,
	))
	dst := image.NewNRGBA(image.Rect(0, 0, size, size))
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, crop, draw.Src, nil)

	return writePNG(orientNRGBA(dst, orientation))
}

// processImage validates and normalises in one step: what the
// normalise_image job runs on the stored upload.
func processImage(data []byte, size int) ([]byte, error) {
	header, err := checkImage(data, size)
	if err != nil {
		return nil, err
	}
	return normaliseImage(data, header.orientation, size)
}

// isRaster reports whether a content type may be rendered inline by the
// browser. Anything else is served as a download; in particular SVG never
// renders on the app origin.
func isRaster(contentType string) bool { return rasterTypes[contentType] }

// LinkPreviewMaxDim bounds a link preview image's longer side.
const LinkPreviewMaxDim = 480

// An animated GIF is decoded and written again frame by frame, so the
// animation survives and only frames, delays and the loop count come
// through (animation.go). The caps bound what a decode may hold, one byte
// a pixel a frame.
const (
	maxGIFFrames = 500
	maxGIFPixels = 100 << 20
)

// fittedImage is what processImageFit wrote.
type fittedImage struct {
	data []byte
	// contentType is image/png, or image/gif for an animation.
	contentType   string
	width, height int
	// first is an animation's first frame as a viewer shows it, at the
	// written size; nil for a still image.
	first image.Image
}

// animationPolicy is what processImageFit does with an animated GIF.
type animationPolicy struct {
	// scale fits an animation within maxDim as well and keeps its first
	// frame as shown (fittedImage.first); otherwise it keeps its own size.
	scale bool
	// maxBytes refuses an animation whose GIF would be larger, as soon
	// as that is known (errLongAnimation); 0 is no cap.
	maxBytes int
}

// keepAnimations writes an animation again at its own size, uncapped:
// what a link preview gets.
var keepAnimations = animationPolicy{}

// processImageFit re-encodes an image to fit within maxDim on its longer
// side, keeping the aspect ratio and transparency and never upscaling: a
// PNG, or a GIF for an animation, which animations says how to treat.
// Same validation, metadata stripping, turning by the EXIF orientation
// and memory bound as processImage.
func processImageFit(data []byte, maxDim int, animations animationPolicy) (fittedImage, error) {
	sniffed, cfg, err := sniffImage(data)
	if err != nil {
		return fittedImage{}, err
	}
	if sniffed == "image/gif" {
		frames, err := gifFrames(data)
		if err != nil {
			return fittedImage{}, errNotAnImage
		}
		if frames > 1 {
			return fitAnimation(data, cfg, frames, maxDim, animations)
		}
	}
	// Reckoned on the header's size, which a GIF's first frame never
	// exceeds; the result is sized from the frame itself.
	fitWidth, fitHeight := fitWithin(cfg.Width, cfg.Height, maxDim)
	header, ok := boundedHeader(data, sniffed, cfg, cfg.Height, fitWidth, fitHeight)
	if !ok {
		return fittedImage{}, errHugeImage
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return fittedImage{}, errNotAnImage
	}
	width, height := fitWithin(src.Bounds().Dx(), src.Bounds().Dy(), maxDim)
	dst := image.NewNRGBA(image.Rect(0, 0, width, height))
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, src.Bounds(), draw.Src, nil)
	turned := orientNRGBA(dst, header.orientation)
	encoded, err := writePNG(turned)
	if err != nil {
		return fittedImage{}, err
	}
	return fittedImage{data: encoded, contentType: "image/png", width: turned.Rect.Dx(), height: turned.Rect.Dy()}, nil
}

// writePNG writes img as a PNG, compressed as far as it goes.
func writePNG(img image.Image) ([]byte, error) {
	var out bytes.Buffer
	if err := (&png.Encoder{CompressionLevel: png.BestCompression}).Encode(&out, img); err != nil {
		return nil, fmt.Errorf("encode png: %w", err)
	}
	return out.Bytes(), nil
}

// fitWithin scales width×height down so the longer side is at most
// maxDim, keeping the aspect ratio and never scaling up.
func fitWithin(width, height, maxDim int) (int, int) {
	longer := max(width, height)
	if longer <= maxDim {
		return width, height
	}
	return max(1, width*maxDim/longer), max(1, height*maxDim/longer)
}

// gifFrames counts the image descriptors in a GIF by walking its blocks,
// which is cheap where decoding every frame is not; the count bounds the
// decode. Malformed input is an error.
func gifFrames(data []byte) (int, error) {
	bad := errors.New("malformed gif")
	if len(data) < 13 || (string(data[:6]) != "GIF87a" && string(data[:6]) != "GIF89a") {
		return 0, bad
	}
	colorTable := func(packed byte) int {
		if packed&0x80 == 0 {
			return 0
		}
		return 3 << ((packed & 7) + 1)
	}
	i := 13 + colorTable(data[10])
	subBlocks := func() error {
		for {
			if i >= len(data) {
				return bad
			}
			n := int(data[i])
			i++
			if n == 0 {
				return nil
			}
			i += n
		}
	}
	frames := 0
	for {
		if i >= len(data) {
			return 0, bad
		}
		switch data[i] {
		case 0x3B:
			return frames, nil
		case 0x21:
			i += 2
			if err := subBlocks(); err != nil {
				return 0, err
			}
		case 0x2C:
			if i+10 > len(data) {
				return 0, bad
			}
			frames++
			i += 10 + colorTable(data[i+9]) + 1
			if err := subBlocks(); err != nil {
				return 0, err
			}
		default:
			return 0, bad
		}
	}
}
