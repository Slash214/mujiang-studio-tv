package elevenlabs

import (
	"errors"
	"strings"
	"testing"

	"infinite-canvas/backend/internal/kernel"
)

func TestElevenLabsPostRejection(t *testing.T) {
	for _, tc := range []struct {
		http       int
		body, code string
		reason     kernel.ErrorReason
		contains   string
	}{
		{401, `{"detail":{"status":"missing_permissions","message":"Key fixture-only lacks voice_generation permission"}}`, "missing_permissions", kernel.ReasonForbidden, "voice_generation"},
		{403, `{"detail":{"code":"missing_permissions","status":"deprecated","message":"fixture-only"}}`, "missing_permissions", kernel.ReasonForbidden, "工作区角色"},
		{401, `{"detail":{"status":"quota_exceeded"}}`, "quota_exceeded", kernel.ReasonQuotaExceeded, "额度"},
		{403, `{"detail":{"status":"paid_plan_required"}}`, "paid_plan_required", kernel.ReasonForbidden, "套餐"},
		{401, `{"detail":{"status":"detected_unusual_activity"}}`, "detected_unusual_activity", kernel.ReasonForbidden, "异常活动"},
		{401, `{"detail":{"status":"invalid_api_key"}}`, "invalid_api_key", kernel.ReasonFailedPrecondition, "密钥"},
		{403, `{"detail":{"status":"fixture-only","message":"fixture-only"}}`, "", kernel.ReasonFailedPrecondition, "未提供可识别"},
		{422, `{"detail":[{"msg":"fixture-only"}]}`, "", kernel.ReasonInvalidArgument, "参数"},
		{503, `{"detail":{"status":"invalid_api_key"}}`, "", kernel.ReasonBadGateway, "未接受"},
	} {
		err := postRejection(reply(tc.http, tc.body))
		var r *Rejection
		var public *kernel.AppError
		if !errors.As(err, &r) || !errors.As(err, &public) || r.HTTPStatus != tc.http || r.ProviderCode != tc.code || public.Reason != tc.reason || !strings.Contains(err.Error(), tc.contains) || strings.Contains(err.Error(), "fixture-only") {
			t.Fatalf("HTTP %d got %+v / %+v", tc.http, r, public)
		}
	}
}
