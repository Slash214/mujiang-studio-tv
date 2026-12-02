package mediatools

import (
	"bufio"
	"bytes"
	"context"
	"fmt"
	"math"
	"os/exec"
	"strconv"
	"strings"
)

func allowedTransition(kind string) bool { return kind == "time_jump" || kind == "location_change" }

// Evaluate one continuous stream so ffmpeg sees both frames of every edit.
func assignCuts(review *VideoReview, requests []ReviewRequest, cuts []float64) {
	for _, at := range cuts {
		for i := range review.Shots {
			shot := &review.Shots[i]
			if i > 0 && math.Abs(at-shot.StartSeconds) <= 0.5/24 {
				if !allowedTransition(requests[i].Transition) {
					shot.BoundaryCut = true
					shot.Warnings = append(shot.Warnings, fmt.Sprintf("第 %d→%d 镜交界出现硬切，未标明时间跳跃或换地点", i, i+1))
				}
				break
			}
			if at > shot.StartSeconds && at < shot.EndSeconds-0.5/24 {
				shot.SceneCuts = append(shot.SceneCuts, at)
				break
			}
		}
	}
	for i := range review.Shots {
		s := &review.Shots[i]
		if len(s.SceneCuts) > 0 {
			s.Warnings = append(s.Warnings, fmt.Sprintf("镜头内切换 %d 次", len(s.SceneCuts)))
		}
	}
}

func scanCuts(ctx context.Context, ffmpeg, path string, review *VideoReview, requests []ReviewRequest) {
	if len(review.Shots) == 0 {
		return
	}
	cmd := exec.CommandContext(ctx, ffmpeg, "-nostdin", "-loglevel", "error", "-protocol_whitelist", "file,pipe", "-i", path, "-t",
		fmt.Sprintf("%.6f", review.Shots[len(review.Shots)-1].EndSeconds), "-an", "-vf", "select='gt(scene,0.15)',metadata=mode=print:key=lavfi.scene_score:file=-", "-f", "null", "-")
	HideConsole(cmd)
	output, err := cmd.Output()
	if err != nil {
		for i := range review.Shots {
			review.Shots[i].Warnings = append(review.Shots[i].Warnings, "硬切检测不可评分")
		}
		return
	}
	var cuts []float64
	lines := bufio.NewScanner(bytes.NewReader(output))
	for lines.Scan() {
		for _, v := range strings.Fields(lines.Text()) {
			if t, ok := strings.CutPrefix(v, "pts_time:"); ok {
				if sec, err := strconv.ParseFloat(t, 64); err == nil {
					cuts = append(cuts, sec)
				}
			}
		}
	}
	assignCuts(review, requests, cuts)
}
