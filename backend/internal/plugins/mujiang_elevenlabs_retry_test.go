package plugins

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/pluginhost"
	localtask "infinite-canvas/backend/internal/task"
)

type paidAttemptStore struct{ modelcatalog.RouteStore }

func (paidAttemptStore) SaveRouteAttempt(*model.RouteAttempt) error { return nil }

// Exercise the installed provider and real plugin host. Replace fetch before the host
// loads any provider, and count POSTs outside the child process so restarts count too.
func TestElevenLabsPaidSubmitNeverReplays(t *testing.T) {
	node, err := exec.LookPath("node")
	if err != nil {
		t.Fatal(err)
	}
	root, err := filepath.Abs("../../..")
	if err != nil {
		t.Fatal(err)
	}
	t.Setenv("CANVAS_OFFICIAL_PLUGIN_DIR", filepath.Join(root, "plugin-packages"))
	rt, err := NewRuntime(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	logPath := filepath.Join(dir, "requests")
	mockHost := filepath.Join(dir, "mock-host.mjs")
	script := fmt.Sprintf(`import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
globalThis.fetch = async (_, init) => {
  const { text } = JSON.parse(init.body);
  appendFileSync(%q, init.method + ' ' + text + '\n');
  if (text === 'timeout') throw new DOMException('deadline expired', 'TimeoutError');
  if (text === 'network') throw new TypeError('connection reset');
  if (text === 'throttle') return new Response(null, {status: 429});
  return new Response(null, {status: 503});
};
await import(pathToFileURL(%q).href);
`, logPath, filepath.Join(root, "agent-host", "plugin-host.mjs"))
	if err := os.WriteFile(mockHost, []byte(script), 0600); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pluginhost.UseCommandForTesting(node, mockHost))
	ctx := generation.WithProtocolRegistry(context.Background(), rt.Registry())
	for _, tc := range []struct{ prompt, cause string }{
		{"server", "HTTP 503"}, {"timeout", "deadline expired"}, {"network", "connection reset"}, {"throttle", "HTTP 429"},
	} {
		t.Run(tc.prompt, func(t *testing.T) {
			input := generation.Input{Mode: "audio", Prompt: tc.prompt, Config: generation.Config{
				InterfaceType: elevenLabsID, Model: "eleven_multilingual_v2", BaseURL: "https://api.elevenlabs.io",
				APIKey: "fixture", AudioVoice: strings.Repeat("x", 20),
			}}
			_, err := generation.RunAudioTask(ctx, input)
			var unknown generation.SubmissionUnknownError
			if !errors.As(err, &unknown) || !strings.Contains(err.Error(), tc.cause) {
				t.Fatalf("expected submission unknown after %s, got %v", tc.cause, err)
			}
			task := model.Task{Type: "canvas_audio", LogicalModelID: "routed", Status: model.TaskStatusFailed}
			attempt := model.RouteAttempt{DispatchState: "dispatching"}
			generation.FinishTaskRouteAttempt(nil, paidAttemptStore{}, &attempt, &task, err, err.Error())
			if attempt.DispatchState != "submission_unknown" || modelcatalog.ShouldSwitchRouteAfterFailure(&task, &attempt, generation.RouteFailureInfo(err)) {
				t.Fatal("failed paid request eligible for route fallback")
			}
			out := localtask.ComputeOutcome(task, "", localtask.OutcomeFacts{DispatchState: attempt.DispatchState})
			if out.Regenerate != "blocked" || out.Reason != "provider_result_pending" {
				t.Fatalf("unexpected audio task outcome: %+v", out)
			}
			log, err := os.ReadFile(logPath)
			if err != nil || strings.Count(string(log), "POST "+tc.prompt+"\n") != 1 {
				t.Fatalf("expected one paid submit, requests=%q err=%v", log, err)
			}
		})
	}
}
