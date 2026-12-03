package project

import (
	"encoding/json"
	"fmt"
	"maps"
	"path"
	"regexp"
	"slices"
	"strings"

	"infinite-canvas/backend/internal/modelcatalog"
	"infinite-canvas/backend/internal/operations"
)

type videoCharacterReference struct {
	nodeID  string
	detail  CharacterDetail
	primary string
}

func canvasReferenceFilename(id, kind string, node map[string]any) string {
	if kind == "image" {
		if node == nil {
			return id + ".png"
		}
		return "reference-" + id + ".png"
	}
	name, _ := node["title"].(string)
	if name = strings.TrimSpace(name); name == "" {
		name = id
	}
	ext := strings.ToLower(path.Ext(name))
	if kind == "audio" {
		if !slices.Contains([]string{".mp3", ".wav", ".m4a", ".ogg", ".flac", ".aac", ".opus", ".webm"}, ext) {
			name += ".mp3"
		}
	} else if !slices.Contains([]string{".mp4", ".mov", ".webm", ".m4v", ".mkv", ".avi"}, ext) {
		name += ".mp4"
	}
	return name
}

var boundCanvasMediaToken = regexp.MustCompile(`@\[(node|asset):([^\]]+)\]`)

func finishVideoReferences(input map[string]any, characters []videoCharacterReference, order []string, appendRef func(string, string, string) error) error {
	cfg := input["config"].(map[string]any)
	raw, err := json.Marshal(cfg["capabilityConfig"])
	if err != nil {
		return err
	}
	var caps modelcatalog.ModelCapabilityConfig
	if err := json.Unmarshal(raw, &caps); err != nil {
		return err
	}
	meta := input["metadata"].(map[string]any)
	if defaults, ok := cfg["videoProviderDefaults"].(map[string]any); ok {
		delete(cfg, "videoProviderDefaults")
		namespace, _ := cfg["interfaceType"].(string)
		opts, _ := meta["providerOptions"].(map[string]any)
		opts = maps.Clone(opts)
		if opts == nil {
			opts = map[string]any{}
		}
		overridden, _ := opts[namespace].(map[string]any)
		merged := maps.Clone(defaults)
		maps.Copy(merged, overridden)
		opts[namespace] = merged
		meta["providerOptions"] = opts
	}
	images, _ := input["referenceImages"].([]any)
	capacity := 0
	if caps.Video != nil {
		capacity = caps.Video.References.MaxImages - len(images) - len(characters)
	}
	used := map[string]bool{}
	source := map[string]string{}
	add := func(c videoCharacterReference, resource string) error {
		id := fmt.Sprintf("character-reference-%d", len(source)+1)
		if err := appendRef(id, "image", "resource:"+resource); err != nil {
			return err
		}
		source[id] = c.nodeID
		used[resource] = true
		return nil
	}
	for _, c := range characters {
		if err := add(c, c.primary); err != nil {
			return err
		}
	}
	for _, c := range characters {
		for _, r := range c.detail.Character.Representations {
			if capacity <= 0 {
				break
			}
			if !used[r.ResourceID] && slices.Contains([]string{"front", "side", "back", "turnaround_sheet"}, r.Role) {
				if err := add(c, r.ResourceID); err != nil {
					return err
				}
				capacity--
			}
		}
	}
	images, _ = input["referenceImages"].([]any)
	rank := func(item any) int {
		id := item.(map[string]any)["id"].(string)
		if parent := source[id]; parent != "" {
			id = parent
		}
		return slices.Index(order, id)
	}
	slices.SortStableFunc(images, func(a, b any) int { return rank(a) - rank(b) })
	labels := map[string]string{}
	idsBySource := map[string][]string{}
	var ids []string
	imageLabels := map[string][]string{}
	audioLabels := map[string][]string{}
	for _, k := range []struct{ field, label string }{{"referenceImages", "图片"}, {"referenceVideos", "视频"}, {"referenceAudios", "音频"}} {
		items, _ := input[k.field].([]any)
		for i, item := range items {
			m := item.(map[string]any)
			id := m["id"].(string)
			label := fmt.Sprintf("@%s%d", k.label, i+1)
			ids = append(ids, id)
			labels[id] = label
			if parent := source[id]; parent != "" {
				idsBySource[parent] = append(idsBySource[parent], id)
				imageLabels[parent] = append(imageLabels[parent], label)
			}
			if k.field == "referenceAudios" {
				key := m["storageKey"].(string)
				audioLabels[key] = append(audioLabels[key], label)
			}
		}
	}
	if stored, ok := meta["videoReferenceOrder"].([]any); ok {
		ordered := []string{}
		for _, v := range stored {
			id, _ := v.(string)
			if slices.Contains(ids, id) && !slices.Contains(ordered, id) {
				ordered = append(ordered, id)
			}
			for _, child := range idsBySource[id] {
				if !slices.Contains(ordered, child) {
					ordered = append(ordered, child)
				}
			}
		}
		for _, id := range ids {
			if !slices.Contains(ordered, id) {
				ordered = append(ordered, id)
			}
		}
		meta["videoReferenceOrder"] = ordered
	}
	var bindings []string
	for i, c := range characters {
		labels[c.nodeID] = fmt.Sprintf("@角色%d", i+1)
		line := fmt.Sprintf("@角色%d 与「%s」指同一角色。该角色外观参考 %s，这些图片均属于同一角色。", i+1, c.detail.Asset.Title, strings.Join(imageLabels[c.nodeID], "、"))
		if voice := c.detail.Character.Voice; voice != nil {
			if audios := audioLabels["resource:"+voice.Profile.SampleResourceID]; len(audios) > 0 {
				line += "该角色音色参考 " + strings.Join(audios, "、") + "。"
			}
		}
		bindings = append(bindings, line)
	}
	prompt := input["prompt"].(string)
	missing := ""
	prompt = boundCanvasMediaToken.ReplaceAllStringFunc(prompt, func(token string) string {
		match := boundCanvasMediaToken.FindStringSubmatch(token)
		if label := labels[match[2]]; match[1] == "node" && label != "" {
			return label
		}
		missing = token
		return token
	})
	if missing != "" {
		return operations.InvalidArg("unavailable_reference", "引用 "+missing+" 没有对应的素材，请重新选择后再生成")
	}
	if len(bindings) > 0 && meta["videoEditOperation"] == "reference_to_video" && caps.Video != nil && slices.Contains(caps.Video.Operations, "reference_to_video") && (caps.Video.References.MaxVideos > 0 || caps.Video.References.MaxAudios > 0) {
		prompt = "【角色与参考素材】\n" + strings.Join(bindings, "\n") + "\n\n" + strings.TrimSpace(prompt)
	}
	input["prompt"] = prompt
	return nil
}
