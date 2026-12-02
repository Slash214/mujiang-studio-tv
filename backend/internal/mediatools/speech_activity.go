package mediatools

import (
	"encoding/binary"
	"math"
)

// A CPU-only voiced-speech activity detector. Analyze 30 ms frames at 8 kHz.
// Require a periodic pitch and a spread of speech-band harmonics, then require
// pitch or spectral movement over the candidate. Energy alone also fires on
// rain, stationary background tones and silence with an elevated noise floor.
type voiceFrame struct {
	voiced              bool
	pitch, color, level float64
}

func voiceFeatures(raw []byte) voiceFrame {
	const samples = 240
	var x [samples]float64
	var energy, mean float64
	for i := range x {
		x[i] = float64(int16(binary.LittleEndian.Uint16(raw[2*i:])))
		mean += x[i]
	}
	mean /= samples
	for i := range x {
		x[i] -= mean
		energy += x[i] * x[i]
	}
	if energy/samples < 45*45 {
		return voiceFrame{}
	}
	best, period := 0., 0
	for lag := 18; lag <= 112; lag++ {
		var dot, a, b float64
		for n := lag; n < samples; n += 2 {
			u, v := x[n], x[n-lag]
			dot += u * v
			a += u * u
			b += v * v
		}
		corr := dot / math.Sqrt(a*b+1)
		if corr > best+0.015 {
			best = corr
			period = lag
		}
	}
	if best < .58 {
		return voiceFrame{}
	}
	// Compare power in six voice bands. Goertzel bins avoid dependencies on
	// native FFT and inference runtimes in desktop builds.
	bands := [6]float64{}
	for k := 3; k < 103; k++ {
		c := 2 * math.Cos(2*math.Pi*float64(k)/samples)
		var y1, y2 float64
		for _, v := range x {
			y0 := v + c*y1 - y2
			y2 = y1
			y1 = y0
		}
		power := y1*y1 + y2*y2 - c*y1*y2
		band := 0
		for _, boundary := range []int{9, 17, 30, 49, 73} {
			if k >= boundary {
				band++
			}
		}
		bands[band] += power
	}
	var total, centroid float64
	for i, v := range bands {
		total += v
		centroid += float64(i) * v
	}
	active := 0
	for _, v := range bands {
		if v > total*.035 {
			active++
		}
	}
	return voiceFrame{active >= 3, float64(period), centroid / math.Max(total, 1), math.Log(energy)}
}

func speechRanges(pcm []byte) [][2]float64 {
	const bytesPerFrame = 480
	frames := len(pcm) / bytesPerFrame
	result := [][2]float64{}
	start, last, count := -1, -1, 0
	var first voiceFrame
	moving := false
	finish := func() {
		if count >= 4 && moving {
			interval := [2]float64{float64(start) * .03, float64(last+1) * .03}
			if n := len(result); n > 0 && interval[0]-result[n-1][1] < .35 {
				result[n-1][1] = interval[1]
			} else {
				result = append(result, interval)
			}
		}
		start, last, count = -1, -1, 0
		moving = false
	}
	for i := 0; i < frames; i++ {
		f := voiceFeatures(pcm[i*bytesPerFrame : (i+1)*bytesPerFrame])
		if !f.voiced {
			if start >= 0 && i-last > 4 {
				finish()
			}
			continue
		}
		if start < 0 {
			start = i
			first = f
		} else if math.Abs(f.pitch-first.pitch) > 2 || math.Abs(f.color-first.color) > .18 || math.Abs(f.level-first.level) > .65 {
			moving = true
		}
		last = i
		count++
	}
	finish()
	return result
}
