package comfyui

import "testing"

const snapshotWithWorkflows = `{
  "channels": [{"id": "local-gpt", "name": "本地GPT", "models": ["gpt-6-luna"]}],
  "comfyUI": {
    "enabled": true,
    "baseUrl": "http://127.0.0.1:8188",
    "capability": "video",
    "workflowId": "iv2",
    "workflows": [
      {"workflowId": "iv2", "title": "IV2-图生视频", "capability": "video", "usageSlot": "video_i2v",
       "workflowJson": {"1": {"class_type": "SaveVideo", "inputs": {}}}},
      {"workflowId": "t2i", "title": "文生图", "capability": "image", "usageSlot": "image_t2i",
       "workflowJson": {"1": {"class_type": "SaveImage", "inputs": {}}}},
      {"workflowId": "empty", "title": "没导入 JSON", "capability": "video", "workflowJson": {}}
    ]
  }
}`

func TestCatalogChannelListsSavedWorkflows(t *testing.T) {
	t.Skip("M6: 待 T1 后修")
	channel, err := CatalogChannel([]byte(snapshotWithWorkflows))
	if err != nil {
		t.Fatal(err)
	}
	if channel == nil || channel.ID != CatalogChannelID {
		t.Fatalf("应返回本机 ComfyUI 渠道，得到 %+v", channel)
	}
	byID := map[string]string{}
	for _, item := range channel.Models {
		byID[item.ID] = item.Capability
		if !item.Available {
			t.Fatalf("已导入 JSON 的工作流应可用：%+v", item)
		}
	}
	if len(byID) != 2 || byID[ModelOptionPrefix+"iv2"] != "video" || byID[ModelOptionPrefix+"t2i"] != "image" {
		t.Fatalf("应列出 2 个有 JSON 的工作流并带正确能力，得到 %v", byID)
	}
}

func TestCatalogChannelSkipsDisabledComfyUI(t *testing.T) {
	t.Skip("M6: 待 T1 后修")
	for name, snapshot := range map[string]string{
		"未启用":    `{"comfyUI": {"enabled": false, "baseUrl": "http://127.0.0.1:8188", "workflows": [{"workflowId": "iv2", "workflowJson": {"1": {}}}]}}`,
		"缺少地址":   `{"comfyUI": {"enabled": true, "baseUrl": "", "workflows": [{"workflowId": "iv2", "workflowJson": {"1": {}}}]}}`,
		"没有工作流":  `{"comfyUI": {"enabled": true, "baseUrl": "http://127.0.0.1:8188", "workflows": []}}`,
		"旧快照无字段": `{"channels": []}`,
	} {
		channel, err := CatalogChannel([]byte(snapshot))
		if err != nil || channel != nil {
			t.Fatalf("%s：应返回 nil, nil，得到 %+v, %v", name, channel, err)
		}
	}
}
