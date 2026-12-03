package task

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"infinite-canvas/backend/internal/generation"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/repository"
	"infinite-canvas/backend/internal/taskruntime"
)

func TestImageGatewayWorkerReclaimsSameRouteOrExpiresWithoutPost(t *testing.T) {
	t.Setenv("CANVAS_ALLOW_PRIVATE_UPSTREAMS", "true")
	for _, mode := range []string{"resume", "timeout"} {
		t.Run(mode, func(t *testing.T) {
			_, db, _ := specializedSQLite(t, nil)
			repo := repository.New(db)
			if err := db.AutoMigrate(&model.RouteAttempt{}, &model.ImageSubmission{}); err != nil {
				t.Fatal(err)
			}
			task := model.Task{ID: "one-image", Type: "canvas_image", UserID: "owner", Status: model.TaskStatusQueued}
			attempt := model.RouteAttempt{ID: "original-route", TaskID: task.ID, Status: "selected", DispatchState: "not_sent"}
			if err := db.Create(&task).Error; err != nil {
				t.Fatal(err)
			}
			if err := db.Create(&attempt).Error; err != nil {
				t.Fatal(err)
			}
			calls := 0
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				calls++
				if calls == 1 {
					w.Header().Set("Retry-After", "120")
					w.Header().Set("X-Request-Id", "trace")
					w.WriteHeader(429)
					w.Write([]byte(`{"error":{"code":"gateway_concurrency_limit"}}`))
					return
				}
				w.Write([]byte("generated"))
			}))
			defer upstream.Close()
			routes := modelcatalog.NewRepoRouteStore(repo)
			terminal := taskruntime.NewTerminal(taskruntime.TerminalDependencies{Repository: repo, Replay: noopTerminalReplay{}, Logger: noopTerminalLogger{}, Outputs: noopTerminalOutputs{}, UserFacingMessage: func(err error) string { return err.Error() }, FailureErrorCode: func(error) string { return "" }, LogFailedAttempt: func(model.Task, error) {}})
			log := func(string, string, string, string, string) error { return nil }
			deps := WorkerExecuteDeps{Repo: repo, Terminal: terminal, Log: log,
				BeginRouteAttempt: func(row *model.Task) (*model.RouteAttempt, error) {
					return generation.BeginTaskRouteAttempt(repo, nil, routes, modelcatalog.TaskInputCodec{}, nil, nil, row)
				},
				ExecuteRoute: func(ctx context.Context, row *model.Task, a *model.RouteAttempt) (RouteExecutionResult, error) {
					if a.ID != attempt.ID {
						t.Fatalf("new route %s", a.ID)
					}
					return ExecuteRouteAttemptLoop(ctx, RouteExecuteDeps{
						MarkDispatching: func(a *model.RouteAttempt) error { return modelcatalog.MarkRouteAttemptDispatching(routes, a) },
						Process: func(ctx context.Context, _ model.Task) (map[string]any, []map[string]any, error) {
							req, _ := http.NewRequestWithContext(ctx, "POST", upstream.URL+"/v1/images/generations", strings.NewReader("{}"))
							data, _, err := generation.DoBinary(req)
							return map[string]any{"image": string(data)}, nil, err
						},
						RefreshState: func(*model.Task) error { return nil },
						FinishAttempt: func(a *model.RouteAttempt, task *model.Task, err error) {
							generation.FinishTaskRouteAttempt(repo, routes, a, task, err, "")
						},
					}, row, a)
				},
				PersistGeneratedMedia: func(_ model.Task, result map[string]any) (map[string]any, error) { return result, nil },
				FinalizeTurnaround:    func(model.Task, map[string]any) (bool, error) { return false, nil },
				SaveTaskCompletion: func(task *model.Task, result, _ []byte, _ bool) error {
					task.Status = model.TaskStatusSucceeded
					task.ResultJSON = string(result)
					return repo.SaveTaskCompletion(task, model.TaskStatusRunning, nil)
				},
			}
			run := func(ctx context.Context) taskruntime.Outcome {
				row, err := repo.ClaimNextTask("worker", time.Minute)
				if err != nil || row == nil {
					t.Fatal(row, err)
				}
				return ExecuteClaimedTask(deps, fakeClaimedSession{ctx, row})
			}
			deadline := time.Now().Add(30 * time.Second)
			ctx, cancel := context.WithDeadline(context.Background(), deadline)
			defer cancel()
			first := run(ctx)
			if first.Kind != taskruntime.KindSuspended || first.Err != nil || calls != 1 {
				t.Fatal(first, calls)
			}
			stored, err := repo.Task(task.ID)
			if err != nil || stored.NextPollAt == nil || !stored.NextPollAt.Equal(deadline) {
				t.Fatal(stored, err)
			}
			// Simulate the scheduler clock reaching the saved wake-up time.
			if err := db.Model(&task).Update("next_poll_at", time.Now().Add(-time.Second)).Error; err != nil {
				t.Fatal(err)
			}
			if mode == "timeout" {
				expired, end := context.WithDeadline(context.Background(), time.Now().Add(-time.Second))
				defer end()
				outcome := run(expired)
				if outcome.Kind != taskruntime.KindRejected || outcome.Err != nil || calls != 1 {
					t.Fatal(outcome, calls)
				}
				return
			}
			outcome := run(ctx)
			if outcome.Kind != taskruntime.KindCompleted || outcome.Err != nil || calls != 2 {
				t.Fatal(outcome, calls)
			}
		})
	}
}
