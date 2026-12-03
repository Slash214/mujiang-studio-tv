package generation

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"
)

func retryImageConcurrency(req *http.Request) ([]byte, string, error) {
	for attempt := 0; ; attempt++ {
		data, mime, err := DoBinaryWithConsumer(req, nil)
		var up HTTPError
		if err == nil || attempt >= 2 || req.GetBody == nil || !errors.As(err, &up) || up.StatusCode != 429 || up.IdempotencyReplayed {
			return data, mime, err
		}
		var response struct {
			Error struct {
				Code   string
				TaskID string `json:"task_id"`
			}
			TaskID string `json:"task_id"`
			ID     string
		}
		if json.Unmarshal([]byte(up.Body), &response) != nil || response.Error.Code != "gateway_concurrency_limit" || response.TaskID != "" || response.Error.TaskID != "" || response.ID != "" {
			return data, mime, err
		}
		delay := max(up.RetryAfter, time.Second<<attempt)
		select {
		case <-req.Context().Done():
			return nil, "", req.Context().Err()
		case <-time.After(delay):
		}
		next := req.Clone(req.Context())
		next.Body, err = req.GetBody()
		if err != nil {
			return nil, "", err
		}
		req = next
	}
}
