package elevenlabs

import "testing"

func TestDesignAuditionLanguage(t *testing.T) {
	for _, row := range [][3]string{{"低沉的英语配音", "", "en"}, {"quiet voice", "Hello my friend", "en"}, {"quiet voice", "", ""}, {"日语女声", "Hello", "ja"}, {"粤语旁白", "", "yue"}} {
		if got := DesignLanguage(row[0], row[1]); got != row[2] {
			t.Fatalf("%v: %s", row, got)
		}
	}
}
