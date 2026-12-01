package asset

import (
	"bytes"
	"encoding/binary"
	"image"
	"image/color"
	"image/png"
)

// TrimGenerationImage crops a static generated image without resampling it.
// Callers must preserve the original bytes and MIME type when cropped is false.
func TrimGenerationImage(data []byte) (output []byte, cropped bool) {
	if len(data) == 0 || len(data) > maxInProcessPreviewFileBytes {
		return data, false
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 ||
		cfg.Width > maxSubprocessPreviewDimension || cfg.Height > maxSubprocessPreviewDimension ||
		cfg.Width > maxInProcessPreviewPixels/cfg.Height {
		return data, false
	}
	switch format {
	case "png", "gif", "jpeg", "webp":
	default:
		return data, false
	}
	if format == "png" && hasUnpreservedPNGDisplayMetadata(data) {
		return data, false
	}
	if isAnimatedImage("image/"+format, data) {
		return data, false
	}
	// A crop of the raw encoded raster would discard this display transform.
	if format == "jpeg" && extractJPEGEXIFOrientation(data) > 1 {
		return data, false
	}
	// The PNG writer does not carry these WebP color and orientation chunks.
	if format == "webp" && len(data) > 20 && string(data[12:16]) == "VP8X" && data[20]&(0x20|0x08) != 0 {
		return data, false
	}
	img, _, err := image.Decode(bytes.NewReader(data))
	if err != nil || img.Bounds().Size() != image.Pt(cfg.Width, cfg.Height) {
		return data, false
	}
	if _, cmyk := img.(*image.CMYK); cmyk {
		return data, false
	}
	rect := trimBorderBounds(img)
	if rect == img.Bounds() || rect.Empty() {
		return data, false
	}
	source, ok := img.(interface {
		SubImage(image.Rectangle) image.Image
	})
	if !ok {
		return data, false
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, source.SubImage(rect)); err != nil {
		return data, false
	}
	return injectPNGICC(buf.Bytes(), extractICCProfile("image/"+format, data)), true
}

// PNG re-encoding preserves samples, but not orientation, gamma, physical aspect
// ratio or HDR declarations. Preserve the whole file when they affect display.
func hasUnpreservedPNGDisplayMetadata(data []byte) bool {
	for pos := len(pngSignature); pos+12 <= len(data); {
		size := uint64(binary.BigEndian.Uint32(data[pos:]))
		if size > uint64(len(data)-pos-12) {
			return true
		}
		switch string(data[pos+4 : pos+8]) {
		case "eXIf", "gAMA", "cHRM", "sRGB", "cICP", "mDCV", "cLLI", "sBIT", "bKGD", "pHYs":
			return true
		case "IEND":
			return false
		}
		pos += int(size) + 12
	}
	return true
}

const borderTolerance = 8 * 257 // 8 levels out of 255, expressed in 16-bit channels.

type borderPixelReader func(int, int) color.RGBA64

func newBorderPixelReader(img image.Image) borderPixelReader {
	// Compare unassociated color on transparent PNGs as well as their alpha.
	switch src := img.(type) {
	case *image.NRGBA:
		return func(x, y int) color.RGBA64 {
			c := src.NRGBAAt(x, y)
			return color.RGBA64{R: uint16(c.R) * 257, G: uint16(c.G) * 257, B: uint16(c.B) * 257, A: uint16(c.A) * 257}
		}
	case *image.NRGBA64:
		return func(x, y int) color.RGBA64 { return color.RGBA64(src.NRGBA64At(x, y)) }
	case image.RGBA64Image:
		return src.RGBA64At
	default:
		return func(x, y int) color.RGBA64 { return color.RGBA64Model.Convert(img.At(x, y)).(color.RGBA64) }
	}
}

func closeBorderColor(a, b color.RGBA64) bool {
	within := func(x, y uint16) bool {
		return max(x, y)-min(x, y) <= borderTolerance
	}
	return within(a.R, b.R) && within(a.G, b.G) && within(a.B, b.B) && within(a.A, b.A)
}

// Scan complete lines against one fixed outside color. At the first non-border
// line, require an actual transition from the preceding line. A smooth gradient
// also eventually exceeds the outside tolerance but has no such boundary.
func leadingBorder(lines, width int, at borderPixelReader) int {
	anchor := at(0, 0)
	for line := 0; line < lines; line++ {
		uniform := true
		for i := 0; i < width; i++ {
			if !closeBorderColor(anchor, at(i, line)) {
				uniform = false
				break
			}
		}
		if uniform {
			continue
		}
		if line > 0 {
			for i := 0; i < width; i++ {
				if !closeBorderColor(at(i, line-1), at(i, line)) {
					return line
				}
			}
		}
		return 0
	}
	return 0 // A uniformly colored image, including a 1-pixel strip, is content.
}

func trimBorderBounds(img image.Image) image.Rectangle {
	original := img.Bounds()
	b := original
	at := newBorderPixelReader(img)
	// A differently colored pair of side borders can hide the horizontal
	// bars until those sides have been removed; one second pass exposes them.
	for pass := 0; pass < 2; pass++ {
		start := b
		top := 0
		if b.Min.Y == original.Min.Y {
			top = leadingBorder(b.Dy(), b.Dx(), func(i, j int) color.RGBA64 { return at(b.Min.X+i, b.Min.Y+j) })
		}
		bottom := 0
		if b.Max.Y == original.Max.Y {
			bottom = leadingBorder(b.Dy(), b.Dx(), func(i, j int) color.RGBA64 { return at(b.Min.X+i, b.Max.Y-1-j) })
		}
		if top+bottom < b.Dy() {
			b.Min.Y += top
			b.Max.Y -= bottom
		}
		left := 0
		if b.Min.X == original.Min.X {
			left = leadingBorder(b.Dx(), b.Dy(), func(i, j int) color.RGBA64 { return at(b.Min.X+j, b.Min.Y+i) })
		}
		right := 0
		if b.Max.X == original.Max.X {
			right = leadingBorder(b.Dx(), b.Dy(), func(i, j int) color.RGBA64 { return at(b.Max.X-1-j, b.Min.Y+i) })
		}
		if left+right < b.Dx() {
			b.Min.X += left
			b.Max.X -= right
		}
		if b == start {
			break
		}
	}
	return b
}
