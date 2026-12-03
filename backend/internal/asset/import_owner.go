package asset

import (
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/repository"
	"net/http"
	"os"
	"strings"
)

func ImportOwnerMedia(repo *repository.Repository, dir, user, op, name string, file *os.File, size int64) (*model.Resource, error) {
	var header [512]byte
	n, _ := file.ReadAt(header[:], 0)
	mime := http.DetectContentType(header[:n])
	kind, _, _ := strings.Cut(mime, "/")
	if kind != "image" && kind != "video" && kind != "audio" {
		return nil, kernel.BadAuthRequest("请选择可识别的图片、视频或音频文件")
	}
	quota := NewFileQuota(repo, func() (FileQuotaPolicy, error) { return FileQuotaPolicy{Unlimited: true}, nil }, nil).SetUnlimited(true)
	svc := NewService(Dependencies{Repository: NewRepository(repo), Blobs: NewFileStore(dir), Quota: quota, LocalStorage: true})
	return svc.UploadLocalFile(user, name, size, kind, 0, 0, 0, file, "resource-import:"+op)
}
