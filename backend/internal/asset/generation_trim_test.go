package asset

import (
	"bytes"
	"encoding/base64"
	"encoding/binary"
	"hash/crc32"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"testing"
)

func trimFixture(t *testing.T, img image.Image, format string) []byte {
	t.Helper()
	var buf bytes.Buffer
	var err error
	switch format {
	case "png":
		err = png.Encode(&buf, img)
	case "jpeg":
		err = jpeg.Encode(&buf, img, &jpeg.Options{Quality: 100})
	case "gif":
		err = gif.Encode(&buf, img, nil)
	}
	if err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestGenerationTrimKeepsExactPixels(t *testing.T) {
	rect := image.Rect(8, 8, 40, 32)
	input := image.NewGray(image.Rect(0, 0, 48, 40))
	for y := range 40 {
		for x := range 48 {
			if image.Pt(x, y).In(rect) {
				input.SetGray(x, y, color.Gray{Y: uint8(80 + ((x+y)%3)*65)})
			}
		}
	}
	for _, format := range []string{"png", "gif", "jpeg"} {
		t.Run(format, func(t *testing.T) {
			data := trimFixture(t, input, format)
			before, _, err := image.Decode(bytes.NewReader(data))
			if err != nil {
				t.Fatal(err)
			}
			out, changed := TrimGenerationImage(data)
			if !changed {
				t.Fatal("border remained")
			}
			after, err := png.Decode(bytes.NewReader(out))
			if err != nil {
				t.Fatal(err)
			}
			if after.Bounds().Size() != rect.Size() {
				t.Fatalf("wrong output bounds: %v", after.Bounds())
			}
			for y := range rect.Dy() {
				for x := range rect.Dx() {
					want := color.RGBA64Model.Convert(before.At(rect.Min.X+x, rect.Min.Y+y))
					if got := color.RGBA64Model.Convert(after.At(x, y)); got != want {
						t.Fatalf("pixel %d,%d = %v want %v", x, y, got, want)
					}
				}
			}
		})
	}
}

func TestGenerationTrimPreservesUnchangedSources(t *testing.T) {
	for _, name := range []string{"solid", "gradient-horizontal", "gradient-vertical", "corners-with-content"} {
		t.Run(name, func(t *testing.T) {
			img := image.NewGray(image.Rect(0, 0, 96, 48))
			for y := range 48 {
				for x := range 96 {
					v := 40
					switch name {
					case "gradient-horizontal":
						v += x
					case "gradient-vertical":
						v += y
					case "corners-with-content":
						if (x+y)%7 == 0 {
							v = 200
						}
					}
					img.SetGray(x, y, color.Gray{Y: uint8(v)})
				}
			}
			data := trimFixture(t, img, "png")
			if out, changed := TrimGenerationImage(data); changed || &out[0] != &data[0] {
				t.Fatal("unchanged image rewritten")
			}
		})
	}
}

func TestGenerationTrimSkipsUnsafeSources(t *testing.T) {
	img := image.NewPaletted(image.Rect(0, 0, 12, 12), color.Palette{color.Black, color.White})
	img.SetColorIndex(4, 4, 1)
	var animation bytes.Buffer
	if err := gif.EncodeAll(&animation, &gif.GIF{Image: []*image.Paletted{img, img}, Delay: []int{2, 2}}); err != nil {
		t.Fatal(err)
	}
	data := trimFixture(t, img, "png")
	huge := bytes.Clone(data)
	binary.BigEndian.PutUint32(huge[16:], 1000000)
	binary.BigEndian.PutUint32(huge[20:], 1000000)
	binary.BigEndian.PutUint32(huge[29:], crc32.ChecksumIEEE(huge[12:29]))
	actl := make([]byte, 20)
	binary.BigEndian.PutUint32(actl, 8)
	copy(actl[4:], "acTL")
	binary.BigEndian.PutUint32(actl[8:], 2)
	binary.BigEndian.PutUint32(actl[16:], crc32.ChecksumIEEE(actl[4:16]))
	apng := append(append(bytes.Clone(data[:33]), actl...), data[33:]...)
	for _, src := range [][]byte{animation.Bytes(), apng, huge, []byte("invalid"), data[:36]} {
		out, changed := TrimGenerationImage(src)
		if changed || &out[0] != &src[0] {
			t.Fatal("unsafe source rewritten")
		}
	}
}

func TestGenerationTrimRequiresWholeLine(t *testing.T) {
	img := image.NewNRGBA(image.Rect(0, 0, 16, 12))
	for y := range 12 {
		for x := range 16 {
			c := color.NRGBA{R: 240, G: 240, B: 240, A: 255}
			if y < 2 {
				c.R = uint8(240 + x%8)
			} else if y == 2 && x == 15 || y > 2 && (x+y)%2 == 0 {
				c = color.NRGBA{B: 190, A: 255}
			}
			img.SetNRGBA(x, y, c)
		}
	}
	if got := trimBorderBounds(img); got != image.Rect(0, 2, 16, 12) {
		t.Fatalf("trimmed %v", got)
	}
}

func TestGenerationTrimWebPAndDisplayMetadata(t *testing.T) {
	// Lossless 16×12 reference fixture with a solid border and a two-color center.
	static, err := base64.StdEncoding.DecodeString("UklGRjQAAABXRUJQVlA4TCcAAAAvD8ACABcwUEKChOxi54/q/Ac+AQUByDA0V0PgszWI6P8EIMrmDyIA")
	if err != nil {
		t.Fatal(err)
	}
	out, cropped := TrimGenerationImage(static)
	if !cropped {
		t.Fatal("static WebP not trimmed")
	}
	result, err := png.Decode(bytes.NewReader(out))
	if err != nil {
		t.Fatal(err)
	}
	if result.Bounds().Size() != image.Pt(10, 8) {
		t.Fatalf("unexpected WebP crop %v", result.Bounds())
	}
	animated, err := base64.StdEncoding.DecodeString("UklGRqAAAABXRUJQVlA4WAoAAAACAAAADwAACwAAQU5JTQYAAAAAAAAAAABBTk1GQgAAAAAAAAAAAA8AAAsAAMgAAAJWUDhMKQAAAC8PwAIAFzBQQoKE7GLnj+r8Bz4BBW3bMB7z0RjgyyCi/+MAkFXx034AAEFOTUYqAAAAAAAAAAAADwAACwAAyAAAAFZQOEwRAAAALw/AAgAH0P/+97//gYjofwAA")
	if err != nil {
		t.Fatal(err)
	}
	if output, changed := TrimGenerationImage(animated); changed || &output[0] != &animated[0] {
		t.Fatal("animated WebP changed")
	}
	for _, kind := range []string{"sRGB", "gAMA", "eXIf", "cHRM"} {
		chunk := make([]byte, 16)
		binary.BigEndian.PutUint32(chunk, 4)
		copy(chunk[4:], kind)
		binary.BigEndian.PutUint32(chunk[8:], 45455)
		binary.BigEndian.PutUint32(chunk[12:], crc32.ChecksumIEEE(chunk[4:12]))
		src := append(append(bytes.Clone(out[:33]), chunk...), out[33:]...)
		if !hasUnpreservedPNGDisplayMetadata(src) {
			t.Fatalf("did not detect %s", kind)
		}
		if kept, changed := TrimGenerationImage(src); changed || &kept[0] != &src[0] {
			t.Fatalf("rewrote %s", kind)
		}
	}
}
