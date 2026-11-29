package kernel

import "testing"

func TestUpdateFailureVocabularyAndWindowsErrnoMapping(t *testing.T) {
	for _, step := range updateSteps {
		if !IsValidUpdateStep(step) {
			t.Fatalf("step %q reported invalid", step)
		}
		meta := UpdateFailureMeta{Step: step, Reason: UpdateReasonFailed, Errno: 32, HasErrno: true, ExitCode: 3221225477, HasExitCode: true}
		formatted := meta.Format()
		parsed, ok := ParseUpdateFailureMeta(formatted)
		if !ok || parsed != meta {
			t.Fatalf("round-trip mismatch for step %q: formatted=%q parsed=%+v ok=%t", step, formatted, parsed, ok)
		}
		if got := SanitizeUpdateFailureMeta(formatted); got != formatted {
			t.Fatalf("step %q did not survive sanitizer: got=%q want=%q", step, got, formatted)
		}
	}
	if IsValidUpdateStep("unknown_step") {
		t.Fatal("unknown_step must be rejected")
	}
	for _, reason := range updateFailureReasons {
		if !reason.Valid() {
			t.Fatalf("reason %q reported invalid", reason)
		}
		meta := UpdateFailureMeta{Reason: reason}
		formatted := meta.Format()
		parsed, ok := ParseUpdateFailureMeta(formatted)
		if !ok || parsed != meta {
			t.Fatalf("round-trip mismatch for reason %q: formatted=%q parsed=%+v ok=%t", reason, formatted, parsed, ok)
		}
		if got := SanitizeUpdateFailureMeta(formatted); got != formatted {
			t.Fatalf("reason %q did not survive sanitizer: got=%q want=%q", reason, got, formatted)
		}
	}
	if UpdateFailureReason("unknown_reason").Valid() {
		t.Fatal("unknown_reason must be rejected")
	}
	for _, item := range updateFailureTextMarkers {
		if !item.reason.Valid() {
			t.Fatalf("text marker %q maps to non-allowlisted reason %q", item.marker, item.reason)
		}
	}
}
