package mediatools

import (
	"strings"
	"testing"
)

func TestReviewBoundariesOnlyExplicitDiscontinuities(t *testing.T) {
	for _, kind := range []string{"", "continuous", "time_jump", "location_change", "other"} {
		requests := []ReviewRequest{{ID: "a", Frames: 24}, {ID: "b", Frames: 24, Transition: kind}, {ID: "c", Frames: 24}}
		review := newReview(requests)
		assignCuts(&review, requests, []float64{.5, 1, 1.5, 2})
		if review.Shots[1].BoundaryCut == allowedTransition(kind) || !review.Shots[2].BoundaryCut || len(review.Shots[0].SceneCuts) != 1 || len(review.Shots[1].SceneCuts) != 1 {
			t.Fatalf("%s: %+v", kind, review)
		}
	}
}
func TestReviewExcludesTimeJumpTitleCardWithoutShiftingSubsequentShots(t *testing.T) {
	requests := []ReviewRequest{{ID: "a", Frames: 24}, {ID: "b", Frames: 96, Transition: "time_jump", CardFrames: 48}, {ID: "c", Frames: 24}}
	review := newReview(requests)
	assignCuts(&review, requests, []float64{1, 1.5, 2.5, 3, 4, 5})
	b, c := review.Shots[1], review.Shots[2]
	if b.StartSeconds != 3 || b.EndSeconds != 5 || len(b.SceneCuts) != 1 || b.SceneCuts[0] != 4 || b.BoundaryCut || c.StartSeconds != 5 || !strings.Contains(c.Warnings[0], "2→3") {
		t.Fatalf("%+v", review)
	}
}
