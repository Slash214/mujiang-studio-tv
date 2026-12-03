package operations

import (
	"encoding/json"
	"infinite-canvas/backend/internal/model"
	"os"
	"path/filepath"
	"strings"
)

func isLocalOwner(ctx *Context) bool {
	return ctx.Caller.Kind == CallerManual && ctx.Caller.LocalOwner && !ctx.Caller.ReadOnly && ctx.UserID != ""
}

type localFileImporter interface {
	ImportOwnerFile(user, op, name string, file *os.File, size int64) (*model.Resource, error)
}

func registerResourceImport(r *Registry) {
	r.Register(Op{ID: "resource.import", Scope: ScopeCanvas, ExternalOnly: true, NoTurnCanvas: true, ReplaySafe: true, Summary: "本机 owner 从绝对路径导入媒体", Params: json.RawMessage(`{"type":"object","properties":{"path":{"type":"string"}},"required":["path"]}`), Handler: func(ctx *Context, raw json.RawMessage) (any, error) {
		if !isLocalOwner(ctx) {
			return nil, PermissionDenied("local_owner_required", "只有已验证的本机 owner 可以导入文件")
		}
		var args struct {
			Path string `json:"path"`
		}
		if err := decodeParams(raw, &args); err != nil {
			return nil, err
		}
		path := filepath.Clean(args.Path)
		if !filepath.IsAbs(path) || strings.HasPrefix(filepath.ToSlash(path), "//") || strings.Contains(strings.TrimPrefix(path, filepath.VolumeName(path)), ":") {
			return nil, InvalidArg("local_file_required", "请选择本机媒体文件的绝对路径")
		}
		resolved, err := filepath.EvalSymlinks(path)
		if err != nil || strings.HasPrefix(filepath.ToSlash(resolved), "//") {
			return nil, InvalidArg("local_file_required", "本机文件不存在或不可读")
		}
		info, err := os.Stat(resolved)
		if err != nil || !info.Mode().IsRegular() {
			return nil, InvalidArg("local_file_required", "请选择普通媒体文件")
		}
		file, err := os.Open(resolved)
		if err != nil {
			return nil, InvalidArg("local_file_required", "无法打开本机文件")
		}
		defer file.Close()
		info, err = file.Stat()
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			return nil, InvalidArg("local_file_required", "请选择非空媒体文件")
		}
		port, ok := ctx.Domain.(localFileImporter)
		if !ok {
			return nil, Unsupported("import_unavailable", "资源导入不可用")
		}
		res, err := port.ImportOwnerFile(ctx.UserID, ctx.OperationID, filepath.Base(path), file, info.Size())
		if err != nil {
			return nil, err
		}
		return map[string]any{"resourceId": res.ID, "kind": res.Kind, "storageKey": "resource:" + res.ID}, nil
	}})
}
