package elevenlabs

import (
	"regexp"
	"strings"
	"unicode"
)

// Infer an explicitly named language first. Only the actual audition text is
// evidence of a spoken language when the description merely describes timbre.
func DesignLanguage(description, preview string) string {
	lower := strings.ToLower(description)
	for _, item := range []struct {
		code  string
		names []string
	}{
		{"yue", []string{"粤语", "粵語", "cantonese"}}, {"zh", []string{"普通话", "中文", "mandarin", "chinese"}},
		{"en", []string{"英语", "英文", "english"}}, {"ja", []string{"日语", "japanese"}}, {"ko", []string{"韩语", "korean"}},
	} {
		for _, name := range item.names {
			if strings.Contains(lower, name) {
				return item.code
			}
		}
	}
	for _, r := range preview {
		if unicode.In(r, unicode.Hiragana, unicode.Katakana) {
			return "ja"
		}
		if unicode.Is(unicode.Hangul, r) {
			return "ko"
		}
	}
	if strings.Contains(preview, "我们") || strings.Contains(preview, "你好") || strings.Contains(preview, "这个") {
		return "zh"
	}
	if englishWords.MatchString(preview) {
		return "en"
	}
	return ""
}

func SpeechLanguage(language string) string {
	v := strings.ToLower(strings.TrimSpace(language))
	if strings.Contains(v, "yue") || strings.Contains(v, "广东话") {
		return "yue"
	}
	if code := DesignLanguage(v, ""); code != "" {
		return code
	}
	short := strings.FieldsFunc(v, func(r rune) bool { return r == '-' || r == '_' })
	if len(short) > 0 && len(short[0]) == 2 && short[0][0] >= 'a' && short[0][0] <= 'z' && short[0][1] >= 'a' && short[0][1] <= 'z' {
		return short[0]
	}
	return ""
}

var englishWords = regexp.MustCompile(`(?i)\b(the|this|that|with|you|your|hello|would|should|could|and|my|are)\b`)
