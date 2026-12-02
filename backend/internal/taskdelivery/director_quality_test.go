package taskdelivery

import (
	"infinite-canvas/backend/internal/mediatools"
	"infinite-canvas/backend/internal/model"
	"testing"
)

func TestDirectorReferencesOnlyResolveOwnedTypedResourceIDs(t *testing.T) {
	calls := 0
	s := StoryboardReviewer{DataDir: t.TempDir(), Lookup: func(user, id string) (*model.Resource, error) {
		calls++
		return &model.Resource{UserID: "other", Kind: "image", ObjectKey: "some-file"}, nil
	}}
	for _, suspicious := range []string{"../asset", "https://example.org/image", "C:\\foo", "/api/resources/id/file"} {
		if s.referencePath("me", suspicious, "image") != "" {
			t.Fatal("unsafe reference accepted")
		}
	}
	if calls != 0 || s.referencePath("me", "valid-id", "image") != "" || calls != 1 {
		t.Fatal("owner-bound lookup required")
	}
}

func TestDirectorMissingToolsIsExplicitlyUnscorable(t *testing.T) {
	t.Setenv("MUJIANG_DIRECTOR_TOOLS", t.TempDir()+"/absent")
	report := mediatools.VideoReview{Shots: []mediatools.ShotReview{{ID: "a"}}}
	StoryboardReviewer{}.directorQuality(t.Context(), "owner", "video", []mediatools.ReviewRequest{{ID: "a"}}, &report)
	if len(report.Shots[0].QualityChecks) != 4 {
		t.Fatal(report)
	}
	for _, q := range report.Shots[0].QualityChecks {
		if q.Status != "unscorable" {
			t.Fatal(q)
		}
	}
}
