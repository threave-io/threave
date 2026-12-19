package channels

import (
	"bytes"
	"image"
	"image/png"
	"testing"
)

func TestPhotoLimitsAndMMSConversion(t *testing.T) {
	encode := func(width, height int) []byte {
		var buf bytes.Buffer
		if err := png.Encode(&buf, image.NewNRGBA(image.Rect(0, 0, width, height))); err != nil {
			t.Fatal(err)
		}
		return buf.Bytes()
	}
	for _, bad := range [][]byte{nil, []byte("not an image"), encode(21, 1), make([]byte, MaxPhotoBytes+1)} {
		if ValidatePhoto(bad) == nil {
			t.Fatal("invalid photo accepted")
		}
	}
	src := encode(2000, 1000)
	small, err := MMSPhoto(src)
	if err != nil || !bytes.Equal(src, small) {
		t.Fatal("small photo changed")
	}
	jpg, err := MMSPhoto(append(src, make([]byte, 600000)...))
	if err != nil {
		t.Fatal(err)
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(jpg))
	if err != nil || len(jpg) > 600000 || format != "jpeg" || cfg.Width != 1600 || cfg.Height != 800 {
		t.Fatal(cfg, format, err)
	}
}
