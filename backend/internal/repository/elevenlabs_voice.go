package repository

import (
	"gorm.io/gorm/clause"
	"infinite-canvas/backend/internal/model"
)

func (r *Repository) DesignPreview(user, id, resource string) (model.ElevenLabsPreview, error) {
	var row model.ElevenLabsPreview
	err := r.db.Where("user_id = ? AND generated_voice_id = ? AND resource_id = ?", user, id, resource).First(&row).Error
	return row, err
}
func (r *Repository) ClaimVoiceSave(user, resource string) (bool, error) {
	result := r.db.Model(&model.ElevenLabsPreview{}).Where("resource_id = ? AND user_id = ? AND saving = ? AND voice_id = ''", resource, user, false).Update("saving", true)
	return result.RowsAffected == 1, result.Error
}
func (r *Repository) FinishVoiceSave(user, resource, id string) error {
	return r.db.Model(&model.ElevenLabsPreview{}).Where("resource_id = ? AND user_id = ? AND saving = ?", resource, user, true).Updates(map[string]any{"voice_id": id, "saving": false}).Error
}
func (r *Repository) EnsureElevenLabsProfile(voice model.VoiceProfile) error {
	conflict := clause.OnConflict{Columns: []clause.Column{{Name: "user_id"}, {Name: "provider"}, {Name: "voice_key"}}, DoNothing: true}
	if voice.SampleResourceID != "" {
		conflict.DoNothing = false
		conflict.DoUpdates = clause.AssignmentColumns([]string{"sample_resource_id"})
	}
	return r.db.Clauses(conflict).Create(&voice).Error
}
