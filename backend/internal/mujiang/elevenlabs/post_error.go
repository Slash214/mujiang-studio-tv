package elevenlabs

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"infinite-canvas/backend/internal/kernel"
)

// Only stable, explicitly recognized provider codes and local messages leave the adapter.
// Provider messages may contain a key, a request ID or submitted text.
type Rejection struct {
	HTTPStatus   int
	ProviderCode string
	public       *kernel.AppError
}

func (r *Rejection) Error() string { return r.public.Message }
func (r *Rejection) Unwrap() error { return r.public }

func postRejection(res *http.Response) error {
	var body struct {
		Detail struct{ Status, Code, Message string }
	}
	_ = json.NewDecoder(io.LimitReader(res.Body, 16<<10)).Decode(&body)
	code := body.Detail.Code
	if code == "" {
		code = body.Detail.Status
	}
	err := kernel.NewAppError(502, "ElevenLabs 未接受本次音色操作")
	// A server failure or redirect cannot establish a definite rejection of a save.
	if res.StatusCode >= 400 && res.StatusCode < 500 {
		switch code {
		case "missing_permissions":
			msg := "ElevenLabs 拒绝访问，请检查密钥和工作区角色的权限"
			if strings.Contains(body.Detail.Message, "voice_generation") {
				msg = "ElevenLabs 提示缺少 Voice Generation（voice_generation）权限，请检查当前密钥和工作区角色"
			}
			err = kernel.Forbidden(msg)
		case "invalid_api_key", "api_key_id_used_as_api_key":
			err = kernel.NewAppError(412, "ElevenLabs 未接受渠道密钥，请检查 API Key 的密钥值")
			err.Reason = kernel.ReasonFailedPrecondition
		case "quota_exceeded", "insufficient_credits":
			err = kernel.QuotaExceeded("ElevenLabs 账号或密钥的可用额度不足")
		case "paid_plan_required", "subscription_required":
			err = kernel.Forbidden("ElevenLabs 要求当前账号使用支持此操作的订阅套餐")
		case "invalid_parameters", "invalid_model_id":
			err = kernel.BadAuthRequest("ElevenLabs 拒绝了音色参数，请检查模型、描述和试听文本")
		case "detected_unusual_activity":
			err = kernel.Forbidden("ElevenLabs 检测到异常活动，已限制本次请求")
		default:
			code = ""
			switch res.StatusCode {
			case 400, 422:
				err = kernel.BadAuthRequest("ElevenLabs 拒绝了音色参数，请检查名称、描述和试听文本")
			case 401, 403:
				err = kernel.NewAppError(412, "ElevenLabs 拒绝了本次音色操作，未提供可识别的原因")
				err.Reason = kernel.ReasonFailedPrecondition
			case 402:
				err = kernel.NewAppError(402, "ElevenLabs 要求检查账号的订阅或付款状态")
				err.Reason = kernel.ReasonFailedPrecondition
			case 429:
				err = kernel.RateLimited("ElevenLabs 限流，请稍后再试")
			}
		}
	} else {
		code = ""
	}
	return &Rejection{HTTPStatus: res.StatusCode, ProviderCode: code, public: err}
}
