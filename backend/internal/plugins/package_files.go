package plugins

import (
	"fmt"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

func (s *Service) ResolvePackageFile(id string, filePath string) (string, string, error) {
	if s == nil || s.runtime == nil {
		return "", "", fmt.Errorf("插件运行时未初始化")
	}
	return s.runtime.ResolvePackageFile(id, filePath)
}

func (c *Runtime) ResolvePackageFile(id string, filePath string) (string, string, error) {
	if c == nil {
		return "", "", fmt.Errorf("插件运行时未初始化")
	}
	trimmedID := strings.TrimSpace(id)
	trimmed := strings.TrimSpace(filePath)
	trimmed = strings.TrimPrefix(trimmed, "/")
	trimmed = strings.TrimPrefix(trimmed, "./")
	requestedRev := ""
	if strings.HasPrefix(trimmed, "@rev-") {
		slashIdx := strings.IndexByte(trimmed, '/')
		if slashIdx < 0 {
			return "", "", packageError(http.StatusBadRequest, "plugin_file_path_invalid", fmt.Sprintf("无效的插件文件路径 %q", filePath))
		}
		requestedRev = strings.ToLower(strings.TrimPrefix(trimmed[:slashIdx], "@rev-"))
		if !validPackageSHA256(requestedRev) {
			return "", "", packageError(http.StatusBadRequest, "plugin_file_path_invalid", fmt.Sprintf("无效的插件版本前缀 %q", filePath))
		}
		trimmed = trimmed[slashIdx+1:]
	}

	c.mu.RLock()
	record, ok := c.plugins[trimmedID]
	c.mu.RUnlock()
	if requestedRev != "" && (!ok || !strings.EqualFold(record.PackageSHA256, requestedRev)) {
		return "", "", packageError(http.StatusConflict, "plugin_revision_superseded", "插件版本已更新或失效")
	}
	pkgDir := strings.TrimSpace(record.PackageDir)
	if !ok {
		return "", "", packageError(http.StatusNotFound, "plugin_not_found", fmt.Sprintf("插件 %q 不存在", id))
	}
	if pkgDir == "" {
		return "", "", packageError(http.StatusNotFound, "plugin_file_not_found", fmt.Sprintf("插件 %q 不包含静态文件目录", id))
	}
	if trimmed == "" || strings.ContainsRune(trimmed, '\\') || path.IsAbs(trimmed) {
		return "", "", packageError(http.StatusBadRequest, "plugin_file_path_invalid", fmt.Sprintf("无效的插件文件路径 %q", filePath))
	}
	cleanRel := path.Clean(trimmed)
	if cleanRel == "." || cleanRel == ".." || strings.HasPrefix(cleanRel, "../") || strings.Contains(cleanRel, "..") {
		return "", "", packageError(http.StatusBadRequest, "plugin_file_path_invalid", fmt.Sprintf("插件文件路径越界 %q", filePath))
	}
	for _, seg := range strings.Split(cleanRel, "/") {
		if seg == "node_modules" || seg == ".git" {
			return "", "", packageError(http.StatusBadRequest, "plugin_file_path_invalid", fmt.Sprintf("禁止访问插件目录 %s", seg))
		}
	}
	ext := strings.ToLower(path.Ext(cleanRel))
	contentType := ""
	switch ext {
	case ".js", ".mjs":
		contentType = "application/javascript; charset=utf-8"
	case ".css":
		contentType = "text/css; charset=utf-8"
	case ".json", ".map":
		contentType = "application/json; charset=utf-8"
	case ".md":
		contentType = "text/markdown; charset=utf-8"
	case ".svg":
		contentType = "image/svg+xml"
	case ".png", ".jpg", ".jpeg", ".webp", ".woff", ".woff2":
		contentType = mime.TypeByExtension(ext)
		if contentType == "" {
			contentType = "application/octet-stream"
		}
	default:
		return "", "", packageError(http.StatusBadRequest, "plugin_file_type_unsupported", fmt.Sprintf("不支持的插件静态资源类型 %q", ext))
	}
	absRoot, err := filepath.Abs(pkgDir)
	if err != nil {
		return "", "", err
	}
	absTarget := filepath.Join(absRoot, filepath.FromSlash(cleanRel))
	relCheck, err := filepath.Rel(absRoot, absTarget)
	if err != nil || strings.HasPrefix(relCheck, "..") || filepath.IsAbs(relCheck) {
		return "", "", packageError(http.StatusBadRequest, "plugin_file_path_invalid", fmt.Sprintf("插件文件路径越界 %q", filePath))
	}
	info, err := os.Stat(absTarget)
	if err != nil || !info.Mode().IsRegular() {
		return "", "", packageError(http.StatusNotFound, "plugin_file_not_found", fmt.Sprintf("插件文件 %q 不存在", cleanRel))
	}
	if realRoot, err := filepath.EvalSymlinks(absRoot); err == nil {
		if realTarget, err := filepath.EvalSymlinks(absTarget); err == nil {
			relReal, relErr := filepath.Rel(realRoot, realTarget)
			if relErr != nil || strings.HasPrefix(relReal, "..") || filepath.IsAbs(relReal) {
				return "", "", packageError(http.StatusBadRequest, "plugin_file_path_invalid", fmt.Sprintf("插件文件软链接越界 %q", filePath))
			}
		}
	}
	return absTarget, contentType, nil
}
