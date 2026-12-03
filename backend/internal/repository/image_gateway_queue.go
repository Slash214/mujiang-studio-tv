package repository

import (
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/model"
	"time"
)

// QueueRejectedImage releases the worker and preserves the original route and task.
// Task and route receipts are checked inside the same transaction as the lease.
func (r *Repository) QueueRejectedImage(task *model.Task, attemptID string, next time.Time) error {
	return r.db.Transaction(func(tx *gorm.DB) error {
		updated := r.taskLeaseWriter(tx.Model(&model.Task{}), task.LeaseOwner).
			Where("id = ? AND status = ? AND COALESCE(provider_request_id, '') = '' AND COALESCE(image_job_id, '') = ''", task.ID, model.TaskStatusRunning).
			Updates(map[string]any{"status": model.TaskStatusQueued, "stage": "图片网关繁忙，排队等待重试", "poll_stage": model.ImageGatewayWait, "next_poll_at": next, "lease_owner": "", "lease_expires_at": nil})
		if updated.Error != nil {
			return updated.Error
		}
		if updated.RowsAffected != 1 {
			return ErrTaskStateConflict
		}
		route := tx.Model(&model.RouteAttempt{}).Where("id = ? AND task_id = ? AND dispatch_state = ? AND COALESCE(provider_request_id, '') = ''", attemptID, task.ID, "rejected_no_job").
			Updates(map[string]any{"status": "selected", "dispatch_state": "not_sent", "completed_at": nil, "failure_code": "", "failure_message": ""})
		if route.Error != nil {
			return route.Error
		}
		if route.RowsAffected != 1 {
			return ErrTaskStateConflict
		}
		return nil
	})
}
