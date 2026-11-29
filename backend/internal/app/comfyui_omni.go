package app

import (
	"fmt"
	"strings"
)

func hasComfyUIOmniReference(graph map[string]interface{}) bool {
	for _, raw := range graph {
		if node, ok := raw.(map[string]interface{}); ok && node["class_type"] == "MiniMaxH3ReferenceToVideo" {
			return true
		}
	}
	return false
}

// Remove only unfilled template loaders on this task's cloned graph. Empty
// optional references must be absent from ComfyUI, not empty filenames.
func prepareComfyUIOmniReferences(graph map[string]interface{}, fields []WorkflowField, input canvasGenerationInput) ([]WorkflowField, error) {
	if !hasComfyUIOmniReference(graph) {
		return fields, nil
	}
	images, videos, audios := len(input.ReferenceImages), len(input.ReferenceVideos), len(input.ReferenceAudios)
	if images > 9 || videos > 3 || audios > 3 || images+videos+audios > 12 {
		return nil, fmt.Errorf("Omni Reference 最多 9 张图片、3 段视频、3 段音频，总计不超过 12 个引用")
	}
	if images+videos == 0 {
		return nil, fmt.Errorf("Omni Reference 至少需要一张图片或一段视频")
	}
	removed := map[string]bool{}
	for _, field := range fields {
		count, supported := map[string]int{"referenceImage": images, "referenceVideo": videos, "referenceAudio": audios}[field.Source]
		if !supported {
			continue
		}
		index := field.SourceIndex
		if field.ImageOrder > 0 {
			index = field.ImageOrder - 1
		}
		if index < count {
			continue
		}
		node, ok := graph[field.NodeID].(map[string]interface{})
		if !ok {
			continue
		}
		inputs, _ := node["inputs"].(map[string]interface{})
		if inputs[field.FieldName] != "" {
			return nil, fmt.Errorf("Omni Reference 未使用的槽位 %s 仍含示例文件，请清空后重试", field.NodeID)
		}
		for _, otherRaw := range graph {
			other, _ := otherRaw.(map[string]interface{})
			otherInputs, _ := other["inputs"].(map[string]interface{})
			for key, value := range otherInputs {
				link, ok := value.([]interface{})
				if !ok || len(link) != 2 || fmt.Sprint(link[0]) != field.NodeID {
					continue
				}
				if other["class_type"] != "MiniMaxH3ReferenceToVideo" || !strings.HasPrefix(key, "ref_") {
					return nil, fmt.Errorf("Omni Reference 空槽位 %s 被其他节点使用，不能自动移除", field.NodeID)
				}
				delete(otherInputs, key)
			}
		}
		delete(graph, field.NodeID)
		removed[field.NodeID] = true
	}
	result := make([]WorkflowField, 0, len(fields))
	for _, field := range fields {
		if !removed[field.NodeID] {
			result = append(result, field)
		}
	}
	return result, nil
}
