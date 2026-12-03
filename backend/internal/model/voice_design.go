package model

// The sample and its remote candidate are issued together by the design endpoint.
// Saving is claimed before the upstream POST; an ambiguous response must not create a second voice.
type ElevenLabsPreview struct {
	ResourceID       string `gorm:"primaryKey;size:36"`
	UserID           string `gorm:"index;size:36"`
	GeneratedVoiceID string `gorm:"size:128"`
	Language         string `gorm:"size:80"`
	Saving           bool
	VoiceID          string `gorm:"size:64"`
}
