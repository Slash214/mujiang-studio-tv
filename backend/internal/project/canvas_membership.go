package project

import (
	"encoding/json"
	"errors"
	"fmt"
	"gorm.io/gorm"
	"infinite-canvas/backend/internal/canvas"
	"infinite-canvas/backend/internal/creativebible"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/operations"
	"infinite-canvas/backend/internal/repository"
	"strings"
	"time"
)

func (s *Service) BibleCharacterSync() creativebible.SyncCharacters { return SyncBibleCharacters }

func CreateForCanvas(repo *repository.Repository, user, title, ratio string) (string, error) {
	if ratio == "" {
		ratio = "16:9"
	}
	if ratio != "16:9" && ratio != "9:16" {
		return "", kernel.BadAuthRequest("画布比例无效")
	}
	if strings.TrimSpace(title) == "" {
		title = "未命名画布"
	}
	title = strings.TrimSpace(title)
	name := title
	for copyNumber := 2; ; copyNumber++ {
		var exists bool
		if err := repo.DB().Model(&model.Project{}).Select("count(*) > 0").Where("user_id = ? AND name = ?", user, name).Scan(&exists).Error; err != nil {
			return "", err
		}
		if !exists {
			break
		}
		name = fmt.Sprintf("%s (%d)", title, copyNumber)
	}
	p, err := New(repo, Dependencies{}).CreateProject(user, CreateProjectRequest{Name: name, AspectRatio: ratio})
	return p.ID, err
}

func SyncBibleCharacters(tx *gorm.DB, user, pid string, previous, next []creativebible.CharacterEntry) error {
	svc := New(repository.New(tx), Dependencies{})
	if _, err := svc.Active(user, pid); err != nil {
		return err
	}
	mapped := map[string]string{}
	for _, c := range previous {
		mapped[c.ID] = c.CharacterAssetID
	}
	seen := map[string]bool{}
	for i := range next {
		c := &next[i]
		if seen[c.ID] {
			return kernel.BadAuthRequest("角色档案 ID 重复")
		}
		seen[c.ID] = true
		if c.CharacterAssetID == "" {
			c.CharacterAssetID = mapped[c.ID]
		}
		if c.CharacterAssetID != "" {
			if _, err := svc.repo.ProjectCharacterAsset(user, pid, c.CharacterAssetID); err != nil {
				return err
			}
			continue
		}
		card, err := svc.CreateProjectCharacter(user, pid, CreateProjectCharacterRequest{Name: c.Name, Definition: map[string]any{"appearance": c.Appearance, "wardrobe": c.Wardrobe, "voiceTimbre": c.Voice, "notes": c.Notes}})
		if err != nil {
			return err
		}
		c.CharacterAssetID = card.Asset.ID
	}
	return nil
}

func attachConflict(reason, msg string) error {
	err := kernel.NewAppError(409, msg)
	err.Reason = kernel.ErrorReason(reason)
	return err
}

func (s *Service) AttachProject(user string, in operations.CanvasAttachInput) (result operations.CanvasAttachment, err error) {
	err = s.repo.Transaction(func(tx *repository.Repository) error {
		row, err := tx.CanvasProjectForUser(user, in.CanvasID)
		if err != nil {
			return err
		}
		if row.Revision != *in.ExpectedRevision {
			return attachConflict("canvas_revision_conflict", "画布版本已变化，请刷新")
		}
		svc := New(tx, Dependencies{})
		pid := in.ProjectID
		if pid != "" {
			if _, err = svc.Active(user, pid); err != nil {
				return err
			}
		}
		if row.ProjectID != "" {
			if row.ProjectID != pid {
				return attachConflict("canvas_project_conflict", "画布已关联其他项目")
			}
			result = operations.CanvasAttachment{CanvasID: row.ID, ProjectID: pid, Revision: row.Revision}
			return nil
		}
		var doc struct {
			AspectRatio string
			Nodes       []struct {
				Title    string
				Metadata struct{ WorkflowKind, CharacterName, CharacterAssetID string }
			}
		}
		if err = json.Unmarshal([]byte(row.PayloadJSON), &doc); err != nil {
			return err
		}
		if pid == "" {
			pid, err = CreateForCanvas(tx, user, in.NewProjectName, doc.AspectRatio)
			if err != nil {
				return err
			}
		}
		cards := map[string]string{}
		for _, node := range doc.Nodes {
			m := node.Metadata
			if m.WorkflowKind != "character" || m.CharacterAssetID == "" {
				continue
			}
			if err = svc.linkExistingCard(user, pid, m.CharacterAssetID); err != nil {
				return err
			}
			name := m.CharacterName
			if name == "" {
				name = node.Title
			}
			if previous, ok := cards[name]; ok && previous != m.CharacterAssetID {
				cards[name] = ""
			} else {
				cards[name] = m.CharacterAssetID
			}
		}
		src, err := creativebible.Get(tx.DB(), user, creativebible.ScopeCanvas, row.ID)
		if err != nil {
			return err
		}
		if !src.IsEmpty() {
			for i := range src.Characters {
				c := &src.Characters[i]
				if c.CharacterAssetID == "" {
					if id, ok := cards[c.Name]; ok {
						if id == "" {
							return attachConflict("canvas_project_conflict", "有多张同名角色卡，请明确档案的角色资产 ID")
						}
						c.CharacterAssetID = id
					}
				}
				if c.CharacterAssetID == "" && c.ReferenceAssetID != "" {
					asset, e := tx.AssetForUser(user, c.ReferenceAssetID)
					if e != nil && !errors.Is(e, gorm.ErrRecordNotFound) {
						return e
					}
					if asset != nil && asset.Category == model.AssetCategoryCharacter {
						c.CharacterAssetID = asset.ID
					}
				}
				if c.CharacterAssetID != "" {
					if err = svc.linkExistingCard(user, pid, c.CharacterAssetID); err != nil {
						return err
					}
				}
			}
			if err = creativebible.MergeIntoProject(tx.DB(), user, pid, src, SyncBibleCharacters); err != nil {
				return err
			}
		}
		before := *row
		row.ProjectID = pid
		row.UpdatedAt = time.Now().UTC()
		row.PayloadJSON, err = canvasPayloadWithProject(row.PayloadJSON, pid, row.UpdatedAt)
		if err != nil {
			return err
		}
		if err = canvas.SaveDocumentWithHistory(tx, &before, row, "project_attach"); err != nil {
			if errors.Is(err, repository.ErrCanvasRevisionConflict) {
				return attachConflict("canvas_revision_conflict", "画布版本已变化，请刷新")
			}
			return err
		}
		if err = tx.BumpProjectRevision(pid); err != nil {
			return err
		}
		result = operations.CanvasAttachment{CanvasID: row.ID, ProjectID: pid, Revision: row.Revision}
		return nil
	})
	return
}
func (s *Service) linkExistingCard(user, pid, id string) error {
	asset, err := s.repo.AssetForUser(user, id)
	if err != nil {
		return err
	}
	if asset.Category != model.AssetCategoryCharacter {
		return gorm.ErrRecordNotFound
	}
	_, err = s.LinkProjectAsset(user, pid, LinkProjectAssetRequest{AssetID: id, Source: AssetSourceCanvas})
	return err
}
