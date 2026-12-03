package creativebible

import (
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
)

func mergeEntries[T comparable](current, incoming []T, id func(T) string) ([]T, error) {
	byID := map[string]T{}
	for _, entry := range current {
		byID[id(entry)] = entry
	}
	for _, entry := range incoming {
		if old, ok := byID[id(entry)]; ok {
			if old != entry {
				return nil, bibleConflict()
			}
			continue
		}
		current = append(current, entry)
		byID[id(entry)] = entry
	}
	return current, nil
}
func bibleConflict() error {
	err := kernel.NewAppError(409, "项目与画布设定集存在冲突，请先核对")
	err.Reason = "canvas_project_conflict"
	return err
}

// MergeIntoProject runs inside the same transaction as the canvas membership write.
func MergeIntoProject(tx *gorm.DB, user, pid string, src Bible, sync SyncCharacters) error {
	dst, err := Get(tx, user, ScopeProject, pid)
	if err != nil {
		return err
	}
	for _, pair := range []struct {
		dst *string
		src string
	}{{&dst.Title, src.Title}, {&dst.Logline, src.Logline}, {&dst.VisualStyle, src.VisualStyle}, {&dst.ColorPalette, src.ColorPalette}, {&dst.CameraRules, src.CameraRules}, {&dst.Taboos, src.Taboos}} {
		if pair.src == "" {
			continue
		}
		if *pair.dst != "" && *pair.dst != pair.src {
			return bibleConflict()
		}
		*pair.dst = pair.src
	}
	chars, err := mergeEntries(dst.Characters, src.Characters, func(c CharacterEntry) string { return c.ID })
	if err != nil {
		return err
	}
	locs, err := mergeEntries(dst.Locations, src.Locations, func(l LocationEntry) string { return l.ID })
	if err != nil {
		return err
	}
	_, err = Save(tx, user, ScopeProject, pid, UpdateInput{ExpectedRevision: &dst.Revision, Title: &dst.Title, Logline: &dst.Logline, VisualStyle: &dst.VisualStyle, ColorPalette: &dst.ColorPalette, CameraRules: &dst.CameraRules, Taboos: &dst.Taboos, Characters: &chars, Locations: &locs}, sync)
	if err != nil {
		return err
	}
	return tx.Delete(&model.SystemSetting{}, "key = ?", settingKey(user, ScopeCanvas, src.ScopeID)).Error
}
