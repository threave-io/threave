package channels

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	_ "image/png"
)

const MaxPhotoBytes = 10_000_000

var ErrPhoto = errors.New("provide a valid PNG or JPEG up to 10 MB with combined width and height up to 10,000 pixels and aspect ratio up to 20:1")

func ValidatePhoto(data []byte) error {
	if len(data) == 0 || len(data) > MaxPhotoBytes {
		return ErrPhoto
	}
	c, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "png" && format != "jpeg") || c.Width <= 0 || c.Height <= 0 {
		return ErrPhoto
	}
	if c.Width > 10000 || c.Height > 10000 || c.Width+c.Height > 10000 ||
		max(c.Width, c.Height) > 20*min(c.Width, c.Height) {
		return ErrPhoto
	}
	return nil
}

// MMSPhoto keeps small images intact. Larger generations are flattened onto
// white and reduced to a carrier-friendly JPEG without a public download URL.
func MMSPhoto(data []byte) ([]byte, error) {
	if err := ValidatePhoto(data); err != nil {
		return nil, err
	}
	const limit = 600000
	if len(data) <= limit {
		return data, nil
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, ErrPhoto
	}
	b := src.Bounds()
	for edge := 1600; edge >= 400; edge /= 2 {
		longest := max(b.Dx(), b.Dy(), edge)
		w, h := b.Dx()*edge/longest, b.Dy()*edge/longest
		dst := image.NewRGBA(image.Rect(0, 0, w, h))
		for y := 0; y < h; y++ {
			for x := 0; x < w; x++ {
				r, g, blue, a := src.At(b.Min.X+x*b.Dx()/w, b.Min.Y+y*b.Dy()/h).RGBA()
				white := 65535 - a
				dst.SetRGBA(x, y, color.RGBA{uint8((r + white) >> 8), uint8((g + white) >> 8), uint8((blue + white) >> 8), 255})
			}
		}
		var out bytes.Buffer
		if err := jpeg.Encode(&out, dst, &jpeg.Options{Quality: 85}); err != nil {
			return nil, err
		}
		if out.Len() <= limit {
			return out.Bytes(), nil
		}
	}
	return nil, ErrPhoto
}
