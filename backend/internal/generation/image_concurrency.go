package generation

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"
)

// ImageGatewayLimit describes a 429 from a direct image submission endpoint.
type ImageGatewayLimit struct {
	Cause    HTTPError
	Rejected bool
}

func (e ImageGatewayLimit) Error() string { return e.Cause.Error() }
func (e ImageGatewayLimit) Unwrap() error { return e.Cause }

func submitGatewayImage(req *http.Request) ([]byte, string, error) {
	data, mime, err := DoBinaryWithConsumer(req, nil)
	var upstream HTTPError
	if !errors.As(err, &upstream) || upstream.StatusCode != http.StatusTooManyRequests {
		return data, mime, err
	}
	return data, mime, ImageGatewayLimit{Cause: upstream, Rejected: !upstream.IdempotencyReplayed && !upstream.ImageReceipt && unacceptedImageLimit(upstream.Body)}
}

func unacceptedImageLimit(body string) bool {
	var response map[string]any
	if json.Unmarshal([]byte(body), &response) != nil {
		return false
	}
	details, _ := response["error"].(map[string]any)
	code, _ := details["code"].(string)
	switch code {
	case "gateway_concurrency_limit", "throttled", "rate_limit_exceeded":
	default:
		return false
	}
	return !hasImageReceipt(response)
}

func hasImageReceipt(fields map[string]any) bool {
	for k, value := range fields {
		switch k {
		case "id", "task_id", "job_id", "provider_request_id", "upstream_task_id", "taskId", "jobId":
			if value != nil && value != "" {
				return true
			}
		case "accepted", "billed", "charged":
			if value != nil && value != false {
				return true
			}
		case "status", "state":
			if value != nil && value != "" && value != "rejected" && value != "throttled" && value != "failed" {
				return true
			}
		}
		switch child := value.(type) {
		case map[string]any:
			if hasImageReceipt(child) {
				return true
			}
		case []any:
			if len(child) > 0 {
				return true
			}
		}
	}
	return false
}

func GatewayRetryTime(err error, attempts int, now, deadline time.Time) (time.Time, bool) {
	var limit ImageGatewayLimit
	if !errors.As(err, &limit) || !limit.Rejected || isImageRecoveryError(err) {
		return time.Time{}, false
	}
	delay := max(time.Second<<min(max(attempts, 1), 6), limit.Cause.RetryAfter)
	next := now.Add(delay)
	if !deadline.IsZero() && deadline.Before(next) {
		next = deadline
	}
	return next, true
}
