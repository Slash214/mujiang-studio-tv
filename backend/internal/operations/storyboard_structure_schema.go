package operations

func storyboardSubShotsSchema() map[string]any {
	text := map[string]any{"type": "string"}
	ref := map[string]any{"type": "object", "additionalProperties": false, "required": []string{"nodeId", "role"}, "properties": map[string]any{
		"nodeId": map[string]any{"type": "string", "minLength": 1},
		"role":   map[string]any{"type": "string", "enum": []string{"character", "environment", "wardrobe", "prop", "weapon", "style", "motion", "audio"}},
	}}
	return map[string]any{"type": "array", "description": "每刀有唯一 ID。第一刀从 0 秒开始，随后严格递增且小于行时长。空数组清除。", "items": map[string]any{
		"type": "object", "additionalProperties": false, "required": []string{"id", "startSec", "shotSize", "camera", "action"},
		"properties": map[string]any{"id": map[string]any{"type": "string", "minLength": 1}, "startSec": map[string]any{"type": "number", "minimum": 0}, "shotSize": text, "camera": text, "action": text, "angleRefNodeId": text, "refs": map[string]any{"type": "array", "items": ref}},
	}}
}
