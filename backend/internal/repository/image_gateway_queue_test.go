package repository

import (
	"errors"
	"gorm.io/driver/sqlite"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
	"testing"
	"time"
)

func TestImageGatewayWaitIsDurableAndLeaseFenced(t *testing.T) {
	for _, mode := range []string{"resume", "cancel", "superseded", "receipt", "route-accepted", "image-job"} {
		t.Run(mode, func(t *testing.T) {
			db, err := gorm.Open(sqlite.Open("file:gateway-"+mode+"?mode=memory&cache=shared"), &gorm.Config{})
			if err != nil {
				t.Fatal(err)
			}
			sql, _ := db.DB()
			defer sql.Close()
			if err := db.AutoMigrate(&model.Task{}, &model.RouteAttempt{}); err != nil {
				t.Fatal(err)
			}
			repo := New(db)
			task := model.Task{ID: "task", UserID: "owner", Status: model.TaskStatusQueued, Type: "canvas_image"}
			if err := db.Create(&task).Error; err != nil {
				t.Fatal(err)
			}
			claimed, err := repo.ClaimNextTask("worker-A", time.Minute)
			if err != nil || claimed == nil {
				t.Fatal(err)
			}
			attempt := model.RouteAttempt{ID: "route", TaskID: task.ID, DispatchState: "rejected_no_job"}
			if mode == "route-accepted" {
				attempt.DispatchState = "accepted"
			}
			if err := db.Create(&attempt).Error; err != nil {
				t.Fatal(err)
			}
			switch mode {
			case "superseded":
				claimed.LeaseOwner = "worker-stale"
			case "image-job":
				if err := db.Model(&task).Update("image_job_id", "gateway-job").Error; err != nil {
					t.Fatal(err)
				}
			case "receipt":
				if err := db.Model(&task).Update("provider_request_id", "existing").Error; err != nil {
					t.Fatal(err)
				}
			}
			next := time.Now().Add(time.Minute)
			err = repo.QueueRejectedImage(claimed, attempt.ID, next)
			if mode == "superseded" || mode == "receipt" || mode == "route-accepted" || mode == "image-job" {
				if !errors.Is(err, ErrTaskStateConflict) {
					t.Fatal(err)
				}
				row, err := repo.Task(task.ID)
				if err != nil || row.Status != model.TaskStatusRunning || row.NextPollAt != nil {
					t.Fatal(row, err)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			repo = New(db)
			stored, err := repo.Task(task.ID)
			if err != nil || stored.PollStage != model.ImageGatewayWait || stored.LeaseOwner != "" || stored.Status != model.TaskStatusQueued {
				t.Fatal(stored, err)
			}
			before, err := repo.ClaimNextTask("worker-B", time.Minute)
			if err != nil || before != nil {
				t.Fatal(before, err)
			}
			if mode == "cancel" {
				ok, err := repo.CancelTaskIfStatus(task.UserID, task.ID, model.TaskStatusQueued, time.Now())
				if err != nil || !ok {
					t.Fatal(ok, err)
				}
			}
			if err := db.Model(&task).Update("next_poll_at", time.Now().Add(-time.Second)).Error; err != nil {
				t.Fatal(err)
			}
			after, err := repo.ClaimNextTask("worker-B", time.Minute)
			if err != nil {
				t.Fatal(err)
			}
			if mode == "cancel" {
				if after != nil {
					t.Fatal(after.ID)
				}
				return
			}
			if after == nil || after.ID != task.ID || after.Attempts != 2 || !after.StartedAt.Equal(*claimed.StartedAt) {
				t.Fatal(after)
			}
			var route model.RouteAttempt
			if err := db.First(&route, "id = ?", attempt.ID).Error; err != nil || route.DispatchState != "not_sent" {
				t.Fatal(route, err)
			}
		})
	}
}
