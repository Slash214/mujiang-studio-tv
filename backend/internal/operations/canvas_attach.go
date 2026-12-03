package operations

import (
	"encoding/json"
	"infinite-canvas/backend/internal/creativebible"
	"strings"
)

type ProjectMembership interface {
	AttachProject(string, CanvasAttachInput) (CanvasAttachment, error)
	BibleCharacterSync() creativebible.SyncCharacters
}

type CanvasAttachInput struct {
	CanvasID         string `json:"canvasId"`
	ExpectedRevision *int64 `json:"expectedRevision"`
	ProjectID        string `json:"projectId"`
	NewProjectName   string `json:"newProjectName"`
}
type CanvasAttachment struct {
	CanvasID  string `json:"canvasId"`
	ProjectID string `json:"projectId"`
	Revision  int64  `json:"revision"`
}

func registerCanvasAttach(r *Registry) {
	r.Register(Op{ID: "canvas.project.attach", Summary: "将独立画布与设定集关联到项目", Scope: ScopeCanvas, ReplaySafe: true,
		Params: json.RawMessage(`{"type":"object","additionalProperties":false,"properties":{"canvasId":{"type":"string"},"expectedRevision":{"type":"integer","minimum":0},"projectId":{"type":"string"},"newProjectName":{"type":"string"}},"required":["canvasId","expectedRevision"],"oneOf":[{"required":["projectId"]},{"required":["newProjectName"]}]}`),
		Handler: func(ctx *Context, raw json.RawMessage) (any, error) {
			var in CanvasAttachInput
			if err := decodeParams(raw, &in); err != nil {
				return nil, err
			}
			in.CanvasID = strings.TrimSpace(in.CanvasID)
			in.ProjectID = strings.TrimSpace(in.ProjectID)
			in.NewProjectName = strings.TrimSpace(in.NewProjectName)
			if in.CanvasID == "" || in.ExpectedRevision == nil || *in.ExpectedRevision < 0 || (in.ProjectID == "") == (in.NewProjectName == "") {
				return nil, InvalidArg("invalid_params", "需要画布、版本及唯一关联目标")
			}
			svc, ok := ctx.Domain.(ProjectMembership)
			if !ok {
				return nil, Unsupported("attach_unavailable", "画布关联服务不可用")
			}
			result, err := svc.AttachProject(ctx.UserID, in)
			return result, mapDomainError(err)
		}})
}

func opCanvasCreate(ctx *Context, params json.RawMessage) (any, error) {
	var args struct {
		AspectRatio string `json:"aspectRatio"`
		CanvasID    string `json:"canvasId"`
		Title       string `json:"title"`
		ProjectID   string `json:"projectId"`
		FolderID    string `json:"folderId"`
	}
	if err := decodeParams(params, &args); err != nil {
		return nil, err
	}
	creator, ok := ctx.Domain.(CanvasProjectCreator)
	if !ok {
		return nil, Unsupported("canvas_create_unavailable", "当前工作区无法创建画布")
	}
	if args.AspectRatio == "" {
		args.AspectRatio = "16:9"
	}
	if args.AspectRatio != "16:9" && args.AspectRatio != "9:16" {
		return nil, InvalidArg("invalid_params", "画布比例无效")
	}
	title := strings.TrimSpace(args.Title)
	if title == "" {
		title = "未命名画布"
	}
	doc := map[string]any{
		"aspectRatio": args.AspectRatio,
		"revision":    int64(0),
		"title":       title,
		"nodes":       []any{},
		"connections": []any{},
		"viewport":    map[string]any{"x": 0, "y": 0, "k": 1},
	}
	if id := strings.TrimSpace(args.CanvasID); id != "" {
		if _, err := ctx.Domain.UserCanvasProject(ctx.UserID, id); err == nil {
			return nil, Conflict("canvas_already_exists", "画布已存在", nil)
		}
		doc["id"] = id
	}
	if projectID := strings.TrimSpace(args.ProjectID); projectID != "" {
		doc["projectId"] = projectID
	}
	if folderID := strings.TrimSpace(args.FolderID); folderID != "" {
		doc["folderId"] = folderID
	}
	raw, err := json.Marshal(doc)
	if err != nil {
		return nil, AsError(err)
	}
	summary, err := creator.UpsertUserCanvasProject(ctx.UserID, raw)
	if err != nil {
		return nil, mapDomainError(err)
	}
	return map[string]any{
		"projectId": summary.ProjectID,
		"canvasId":  summary.ID,
		"title":     summary.Title,
		"revision":  summary.Revision,
		"createdAt": summary.CreatedAt,
		"updatedAt": summary.UpdatedAt,
	}, nil
}
