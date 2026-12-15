package files_test

import (
	"bytes"
	"context"
	"encoding/binary"
	"errors"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"math/rand/v2"
	"net/http"
	"testing"
	"time"

	"connectrpc.com/connect"

	"github.com/getstoop/stoop/internal/files"
)

// emojiRefusal checks a refused emoji image: InvalidArgument, in the
// words a person reads.
func emojiRefusal(t *testing.T, err error, want, what string) {
	t.Helper()
	var cerr *connect.Error
	if !errors.As(err, &cerr) || cerr.Code() != connect.CodeInvalidArgument || cerr.Message() != want {
		t.Errorf("%s: got %v, want InvalidArgument %q", what, err, want)
	}
}

// animatedGIF is width×height with frames that each paint only the
// left half, cleared to the background after, over a transparent
// screen: what a viewer shows depends on the disposal being honoured.
func animatedGIF(t *testing.T, width, height, frames int) []byte {
	t.Helper()
	palette := color.Palette{color.RGBA{}, color.RGBA{R: 255, A: 255}, color.RGBA{B: 255, A: 255}}
	animation := &gif.GIF{LoopCount: 0, Config: image.Config{ColorModel: palette, Width: width, Height: height}}
	for frame := range frames {
		img := image.NewPaletted(image.Rect(0, 0, width/2, height), palette)
		for i := range img.Pix {
			img.Pix[i] = uint8(1 + frame%2)
		}
		animation.Image = append(animation.Image, img)
		animation.Delay = append(animation.Delay, 10+frame)
		animation.Disposal = append(animation.Disposal, gif.DisposalBackground)
	}
	var out bytes.Buffer
	if err := gif.EncodeAll(&out, animation); err != nil {
		t.Fatal(err)
	}
	return out.Bytes()
}

// fileBytes is a stored file as GET /files/{id} serves it to a signed-in
// person who shares nothing with its uploader.
func (f *fixture) fileBytes(t *testing.T, id string) ([]byte, *http.Response) {
	t.Helper()
	res := f.getRange(t, http.MethodGet, id, "other", nil)
	body, _ := io.ReadAll(res.Body)
	if res.StatusCode != http.StatusOK {
		t.Fatalf("GET %s: %d", id, res.StatusCode)
	}
	return body, res
}

func TestEmojiStillImageIsOnePNG(t *testing.T) {
	fixture := setup(t)
	// 300×150 with a transparent right half.
	img := image.NewNRGBA(image.Rect(0, 0, 300, 150))
	for row := range 150 {
		for column := range 150 {
			img.Set(column, row, color.NRGBA{G: 200, A: 255})
		}
	}
	var upload bytes.Buffer
	if err := png.Encode(&upload, img); err != nil {
		t.Fatal(err)
	}
	fileID, stillID, err := fixture.svc.StoreEmojiImage(context.Background(), fixture.owner, upload.Bytes())
	if err != nil {
		t.Fatal(err)
	}
	if stillID != "" {
		t.Errorf("a still image got a still copy %s", stillID)
	}
	body, res := fixture.fileBytes(t, fileID)
	if got := res.Header.Get("Content-Type"); got != "image/png" {
		t.Errorf("Content-Type = %q", got)
	}
	if got := res.Header.Get("Cache-Control"); got != "private, max-age=31536000, immutable" {
		t.Errorf("Cache-Control = %q", got)
	}
	stored, err := png.Decode(bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if size := stored.Bounds().Size(); size.X != 128 || size.Y != 64 {
		t.Errorf("stored %v, want 128×64 (the shape kept, not cropped)", size)
	}
	if _, _, _, alpha := stored.At(120, 32).RGBA(); alpha != 0 {
		t.Errorf("the transparent half has alpha %d", alpha)
	}
	if _, green, _, alpha := stored.At(8, 32).RGBA(); alpha != 0xffff || green == 0 {
		t.Errorf("the green half reads %v", stored.At(8, 32))
	}
}

func TestEmojiAnimationKeepsFramesWithAStill(t *testing.T) {
	fixture := setup(t)
	fileID, stillID, err := fixture.svc.StoreEmojiImage(context.Background(), fixture.owner, animatedGIF(t, 256, 128, 6))
	if err != nil {
		t.Fatal(err)
	}
	if stillID == "" {
		t.Fatal("an animation got no still")
	}
	body, res := fixture.fileBytes(t, fileID)
	if got := res.Header.Get("Content-Type"); got != "image/gif" {
		t.Errorf("Content-Type = %q", got)
	}
	animation, err := gif.DecodeAll(bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if len(animation.Image) != 6 || animation.LoopCount != 0 {
		t.Fatalf("frames %d loop %d, want 6 looping", len(animation.Image), animation.LoopCount)
	}
	if animation.Config.Width != 128 || animation.Config.Height != 64 {
		t.Errorf("screen %d×%d, want 128×64", animation.Config.Width, animation.Config.Height)
	}
	for index, frame := range animation.Image {
		if animation.Delay[index] != 10+index {
			t.Errorf("frame %d delay %d", index, animation.Delay[index])
		}
		// Each frame painted the left half; the right is transparent.
		want := color.RGBA{R: 255, A: 255}
		if index%2 == 1 {
			want = color.RGBA{B: 255, A: 255}
		}
		if got := color.RGBAModel.Convert(frame.At(16, 32)); got != want {
			t.Errorf("frame %d left = %v, want %v", index, got, want)
		}
		if _, _, _, alpha := frame.At(112, 32).RGBA(); alpha != 0 {
			t.Errorf("frame %d right has alpha %d", index, alpha)
		}
	}

	stillBody, stillRes := fixture.fileBytes(t, stillID)
	if got := stillRes.Header.Get("Content-Type"); got != "image/png" {
		t.Errorf("still Content-Type = %q", got)
	}
	still, err := png.Decode(bytes.NewReader(stillBody))
	if err != nil {
		t.Fatal(err)
	}
	if size := still.Bounds().Size(); size.X != 128 || size.Y != 64 {
		t.Errorf("still %v, want 128×64", size)
	}
	if got := color.RGBAModel.Convert(still.At(16, 32)); got != (color.RGBA{R: 255, A: 255}) {
		t.Errorf("still left = %v, want the first frame's red", got)
	}
	if _, _, _, alpha := still.At(112, 32).RGBA(); alpha != 0 {
		t.Errorf("still right has alpha %d", alpha)
	}
}

// A small animation is written again as it is, with its still.
func TestEmojiSmallAnimationKeepsItsSize(t *testing.T) {
	fixture := setup(t)
	fileID, stillID, err := fixture.svc.StoreEmojiImage(context.Background(), fixture.owner, animatedGIF(t, 64, 32, 3))
	if err != nil || stillID == "" {
		t.Fatalf("%v, still %q", err, stillID)
	}
	body, _ := fixture.fileBytes(t, fileID)
	animation, err := gif.DecodeAll(bytes.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if len(animation.Image) != 3 || animation.Config.Width != 64 || animation.Config.Height != 32 {
		t.Errorf("%d frames on %d×%d, want 3 on 64×32", len(animation.Image), animation.Config.Width, animation.Config.Height)
	}
}

// What a photo carries besides its pixels (here an EXIF block naming a
// place) is not in what is stored.
func TestEmojiDropsMetadata(t *testing.T) {
	fixture := setup(t)
	var plain bytes.Buffer
	if err := jpeg.Encode(&plain, testImage(64, 64), nil); err != nil {
		t.Fatal(err)
	}
	const secret = "Exif\x00\x00GPS 51.5007 -0.1246 a front step on Albert Road"
	segment := make([]byte, 4, 4+len(secret))
	segment[0], segment[1] = 0xFF, 0xE1
	binary.BigEndian.PutUint16(segment[2:], uint16(2+len(secret)))
	segment = append(segment, secret...)
	upload := append(append(append([]byte{}, plain.Bytes()[:2]...), segment...), plain.Bytes()[2:]...)

	fileID, _, err := fixture.svc.StoreEmojiImage(context.Background(), fixture.owner, upload)
	if err != nil {
		t.Fatal(err)
	}
	body, _ := fixture.fileBytes(t, fileID)
	if bytes.Contains(body, []byte("Albert Road")) || bytes.Contains(body, []byte("Exif")) {
		t.Error("the stored emoji kept the photo's metadata")
	}
	if _, err := png.Decode(bytes.NewReader(body)); err != nil {
		t.Errorf("stored emoji is not a PNG: %v", err)
	}
}

func TestEmojiRefusals(t *testing.T) {
	fixture := setup(t)
	ctx := context.Background()

	_, _, err := fixture.svc.StoreEmojiImage(ctx, fixture.owner, nil)
	emojiRefusal(t, err, "Choose an image.", "no image")

	_, _, err = fixture.svc.StoreEmojiImage(ctx, fixture.owner, make([]byte, files.MaxEmojiUploadBytes+1))
	emojiRefusal(t, err, "That image is over 1 MB.", "over 1 MB")

	_, _, err = fixture.svc.StoreEmojiImage(ctx, fixture.owner, []byte("not a picture at all"))
	emojiRefusal(t, err, "That isn’t a PNG, JPEG, GIF or WebP image.", "not an image")

	animatedWebP := []byte("RIFF\x00\x00\x00\x00WEBPVP8X\x0a\x00\x00\x00\x02\x00\x00\x00\x0f\x00\x00\x0f\x00\x00")
	_, _, err = fixture.svc.StoreEmojiImage(ctx, fixture.owner, animatedWebP)
	emojiRefusal(t, err, "Animated WebP isn’t supported. Use a GIF instead.", "animated WebP")

	var huge bytes.Buffer
	if err := png.Encode(&huge, image.NewGray(image.Rect(0, 0, 4100, 4100))); err != nil {
		t.Fatal(err)
	}
	_, _, err = fixture.svc.StoreEmojiImage(ctx, fixture.owner, huge.Bytes())
	emojiRefusal(t, err, "That image is too large to resize. Try a smaller one.", "too many pixels")

	// Noise compresses badly: 30 frames of it at 128×128 fit in the
	// upload's 1 MB and not in an animation's 256 KB.
	palette := make(color.Palette, 256)
	for i := range palette {
		palette[i] = color.RGBA{R: uint8(i), G: uint8(255 - i), B: uint8(i * 7), A: 255}
	}
	noisy := &gif.GIF{}
	random := rand.New(rand.NewPCG(1, 2))
	for range 30 {
		frame := image.NewPaletted(image.Rect(0, 0, 128, 128), palette)
		for i := range frame.Pix {
			frame.Pix[i] = uint8(random.IntN(256))
		}
		noisy.Image = append(noisy.Image, frame)
		noisy.Delay = append(noisy.Delay, 5)
	}
	var long bytes.Buffer
	if err := gif.EncodeAll(&long, noisy); err != nil {
		t.Fatal(err)
	}
	if long.Len() > files.MaxEmojiUploadBytes {
		t.Fatalf("the noisy GIF is %d bytes, over the upload cap", long.Len())
	}
	_, _, err = fixture.svc.StoreEmojiImage(ctx, fixture.owner, long.Bytes())
	emojiRefusal(t, err, "That animation is over 256 KB once resized. Try a shorter one.", "long animation")

	var count int
	if err := fixture.pool.QueryRow(ctx, `SELECT count(*) FROM files WHERE kind = 'emoji'`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Errorf("refused uploads left %d emoji files", count)
	}
}

// An emoji's files go with DeleteFiles, rows and blobs both.
func TestEmojiFilesDelete(t *testing.T) {
	fixture := setup(t)
	ctx := context.Background()
	fileID, stillID, err := fixture.svc.StoreEmojiImage(ctx, fixture.owner, animatedGIF(t, 32, 32, 2))
	if err != nil {
		t.Fatal(err)
	}
	if err := fixture.svc.DeleteFiles(ctx, []string{fileID, stillID}); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{fileID, stillID} {
		if fixture.rowExists(t, id) {
			t.Errorf("file %s is still there", id)
		}
		if _, err := fixture.store.Stat(ctx, "emoji/"+id); err == nil {
			t.Errorf("blob of %s is still there", id)
		}
	}
}

// The sweep leaves an emoji's files while chat names them, and takes
// those it does not once they are past the grace period; storage counts
// what is kept.
func TestSweepTakesOrphanEmojiFiles(t *testing.T) {
	fixture := setup(t)
	old := 48 * time.Hour
	live, liveKey := fixture.fileRow(t, "emoji", old)
	liveStill, liveStillKey := fixture.fileRow(t, "emoji", old)
	orphan, orphanKey := fixture.fileRow(t, "emoji", old)
	fixture.spaces.referenced = map[string]bool{live: true, liveStill: true}

	rep, err := fixture.svc.Sweep(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if rep.Files != 1 {
		t.Errorf("report: %+v", rep)
	}
	for name, file := range map[string]struct {
		id, key string
		want    bool
	}{
		"live image": {live, liveKey, true}, "live still": {liveStill, liveStillKey, true}, "orphan": {orphan, orphanKey, false},
	} {
		if fixture.rowExists(t, file.id) != file.want || fixture.blobExists(t, file.key) != file.want {
			t.Errorf("%s: row %v blob %v, want %v", name, fixture.rowExists(t, file.id), fixture.blobExists(t, file.key), file.want)
		}
	}
	usage, err := fixture.svc.StorageUsage(context.Background())
	if err != nil || usage.Files != 2 {
		t.Errorf("usage %+v (%v), want the two live files", usage, err)
	}
}
