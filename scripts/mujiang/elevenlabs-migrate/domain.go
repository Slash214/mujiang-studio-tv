// Built inside the backend module by the migration command's Go overlay.
package main

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"gorm.io/gorm"
	"infinite-canvas/backend/internal/database"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/project"
	"infinite-canvas/backend/internal/repository"
)

type plan struct {
	Stage, Canvas, User, Digest, Project string
	Revision                             int64
	Names                                []string
	Voices                               map[string]string
}

type object = map[string]any

func apply(tx *gorm.DB, p plan) error {
	repo := repository.New(tx)
	service := project.New(repo, project.Dependencies{})
	canvas, err := repo.CanvasProjectForUser(p.User, p.Canvas)
	if err != nil {
		return err
	}
	if canvas.Revision != p.Revision || fmt.Sprintf("%x", sha256.Sum256([]byte(canvas.PayloadJSON))) != p.Digest || canvas.ProjectID != p.Project {
		return errors.New("画布已变更，请重新生成计划")
	}
	var doc object
	if err := json.Unmarshal([]byte(canvas.PayloadJSON), &doc); err != nil {
		return err
	}
	nodes, ok := doc["nodes"].([]any)
	if !ok {
		return errors.New("缺少画布节点")
	}
	if p.Stage == "A" {
		if canvas.ProjectID != "" {
			return errors.New("画布已有项目关联")
		}
		item, err := service.CreateProject(p.User, project.CreateProjectRequest{Name: "既往", AspectRatio: "16:9"})
		if err != nil {
			return err
		}
		canvas.ProjectID, doc["projectId"] = item.ID, item.ID
	} else if p.Stage != "B" || canvas.ProjectID == "" {
		return errors.New("先完成角色建档")
	}
	for _, name := range p.Names {
		var image, card object
		for _, raw := range nodes {
			node, _ := raw.(object)
			meta, _ := node["metadata"].(object)
			if node["type"] == "image" && node["title"] == "角色_"+name {
				if image != nil {
					return fmt.Errorf("角色图片重复 %s", name)
				}
				image = node
			}
			if meta["workflowKind"] == "character" && meta["characterName"] == name {
				if card != nil {
					return fmt.Errorf("角色引用重复 %s", name)
				}
				card = node
			}
		}
		if p.Stage == "A" && (image == nil || card != nil) {
			return fmt.Errorf("角色原图与计划不符 %s", name)
		}
		var detail project.CharacterDetail
		if card == nil {
			if p.Stage == "B" && name != "风怜" && name != "旁白" {
				return fmt.Errorf("未找到角色卡 %s", name)
			}
			if p.Stage == "B" {
				var matches int64
				if err := tx.Table("assets").Joins("join project_asset_links l on l.asset_id=assets.id").Where("l.project_id=? and assets.title=? and assets.category='character'", canvas.ProjectID, name).Count(&matches).Error; err != nil {
					return err
				}
				if matches != 0 {
					return fmt.Errorf("项目已有同名角色 %s，请先核对", name)
				}
			}
			detail, err = service.CreateProjectCharacter(p.User, canvas.ProjectID, project.CreateProjectCharacterRequest{Name: name, Definition: object{}})
			if err != nil {
				return err
			}
		} else {
			meta := card["metadata"].(object)
			id, _ := meta["characterAssetId"].(string)
			detail, err = service.ProjectCharacter(p.User, canvas.ProjectID, id)
			if err != nil {
				return err
			}
			if detail.Asset.Title != name || detail.Character.VersionID != meta["characterVersionId"] {
				return errors.New("引用版本已变化")
			}
		}
		if p.Stage == "A" {
			meta, _ := image["metadata"].(object)
			storage, _ := meta["storageKey"].(string)
			if strings.HasPrefix(storage, "resource:") && strings.TrimSpace(strings.TrimPrefix(storage, "resource:")) != "" {
				detail, err = service.ReplaceProjectCharacterRepresentations(p.User, canvas.ProjectID, detail.Asset.ID, project.ReplaceCharacterRepresentationsRequest{Representations: []project.CharacterRepresentationInput{{Role: "primary", ResourceID: strings.TrimPrefix(storage, "resource:")}}})
				if err != nil {
					return err
				}
			} else {
				fmt.Fprintf(os.Stderr, "%s 缺少服务端主参考图；请先运行 rebind-local-images 并重新规划建档。\n", name)
			}
			pos, ok := image["position"].(object)
			if !ok {
				return errors.New("图片位置缺失")
			}
			x, xok := pos["x"].(float64)
			y, yok := pos["y"].(float64)
			w, wok := image["width"].(float64)
			if !xok || !yok || !wok {
				return errors.New("图片尺寸或坐标无效")
			}
			card = object{"id": kernel.NewID(), "type": "text", "title": name, "width": 320, "height": 260, "position": object{"x": x + w + 24, "y": y}, "metadata": object{
				"workflowKind": "character", "assetId": detail.Asset.ID, "characterAssetId": detail.Asset.ID, "characterName": name, "characterVersionPolicy": "current", "characterDefinition": detail.Character.Definition, "status": "success",
			}}
			nodes = append(nodes, card)
		} else {
			if detail.Character.Voice != nil {
				return fmt.Errorf("角色已有音色 %s", name)
			}
			now := time.Now()
			profile := model.VoiceProfile{ID: kernel.NewID(), UserID: p.User, Name: name, Provider: "mujiang-elevenlabs", VoiceKey: p.Voices[name], Language: "zh", CompatibleModelsJSON: `["eleven_multilingual_v2"]`, Status: "active", CreatedAt: now, UpdatedAt: now}
			if err := repo.CreateVoiceProfile(&profile); err != nil {
				return err
			}
			detail, err = service.BindProjectCharacterVoice(p.User, canvas.ProjectID, detail.Asset.ID, project.BindCharacterVoiceRequest{VoiceProfileID: profile.ID})
			if err != nil {
				return err
			}
		}
		if card != nil {
			meta := card["metadata"].(object)
			meta["characterVersionId"], meta["characterVisualStatus"], meta["characterVoiceStatus"] = detail.Character.VersionID, detail.Character.VisualStatus, detail.Character.VoiceStatus
			if v := detail.Character.Voice; v != nil {
				meta["characterVoiceName"] = v.Profile.Name
				meta["characterVoiceProfile"] = object{"provider": v.Profile.Provider, "name": v.Profile.Name, "language": v.Profile.Language, "timbre": v.Profile.Timbre}
			}
		}
	}
	doc["nodes"] = nodes
	raw, err := json.Marshal(doc)
	if err != nil {
		return err
	}
	canvas.PayloadJSON, canvas.UpdatedAt = string(raw), time.Now()
	return repo.UpsertCanvasProject(canvas)
}

// Temporary triggers record only changes made by this transaction. They disappear
// with the connection and never change the workspace's persistent schema.
func recordChanges(tx *gorm.DB) error {
	if err := tx.Exec("CREATE TEMP TABLE changes (seq INTEGER PRIMARY KEY, name TEXT, old TEXT, new TEXT)").Error; err != nil {
		return err
	}
	for _, table := range strings.Fields("projects workflow_template_versions workflow_instances workflow_step_instances assets asset_versions asset_representations project_asset_links project_asset_folders voice_profiles character_voice_bindings canvas_projects") {
		var columns []string
		if err := tx.Raw("SELECT name FROM pragma_table_info(?)", table).Scan(&columns).Error; err != nil {
			return err
		}
		row := func(side string) string {
			var fields []string
			for _, c := range columns {
				fields = append(fields, fmt.Sprintf("'%s', %s.\"%s\"", c, side, c))
			}
			return "json_object(" + strings.Join(fields, ",") + ")"
		}
		for _, op := range []string{"INSERT", "UPDATE", "DELETE"} {
			old, next := "NULL", "NULL"
			if op != "INSERT" {
				old = row("OLD")
			}
			if op != "DELETE" {
				next = row("NEW")
			}
			sql := fmt.Sprintf("CREATE TEMP TRIGGER log_%s_%s AFTER %s ON main.%s BEGIN INSERT INTO changes(name,old,new) VALUES('%s',%s,%s); END", table, op, op, table, table, old, next)
			if err := tx.Exec(sql).Error; err != nil {
				return err
			}
		}
	}
	return nil
}

func run() error {
	if len(os.Args) != 4 {
		return errors.New("expected demo database, plan, receipt")
	}
	dbPath, err := filepath.EvalSymlinks(os.Args[1])
	if err != nil {
		return err
	}
	if filepath.Base(dbPath) != "open_ai_canvas.db" || filepath.Base(filepath.Dir(dbPath)) != "demo-workbench-20261129" || filepath.Base(filepath.Dir(filepath.Dir(dbPath))) != ".local" {
		return errors.New("需要演练副本")
	}
	raw, err := os.ReadFile(os.Args[2])
	if err != nil {
		return err
	}
	var p plan
	if err = json.Unmarshal(raw, &p); err != nil {
		return err
	}
	db, err := database.Open(database.Config{DSN: dbPath + "?mode=rw&_txlock=immediate&_busy_timeout=5000&_foreign_keys=on"})
	if err != nil {
		return err
	}
	return db.Transaction(func(tx *gorm.DB) error {
		if err := recordChanges(tx); err != nil {
			return err
		}
		if err := apply(tx, p); err != nil {
			return err
		}
		var journal []struct {
			Name     string
			Old, New *string
		}
		if err := tx.Raw("SELECT name,old,new FROM changes ORDER BY seq").Scan(&journal).Error; err != nil {
			return err
		}
		receipt := os.Args[3]
		// A crash after receipt publication and before SQLite commit leaves the
		// original canvas revision. apply already verified it under the write lock.
		if _, err := os.Stat(receipt); err == nil {
			if err := os.Rename(receipt, receipt+".uncommitted-"+kernel.NewID()); err != nil {
				return err
			}
		} else if !errors.Is(err, os.ErrNotExist) {
			return err
		}
		out, err := os.CreateTemp(filepath.Dir(receipt), ".elevenlabs-receipt-*")
		if err != nil {
			return err
		}
		defer os.Remove(out.Name())
		if err = json.NewEncoder(out).Encode(journal); err != nil {
			out.Close()
			return err
		}
		if err = out.Sync(); err != nil {
			out.Close()
			return err
		}
		if err = out.Close(); err != nil {
			return err
		}
		// Publish a complete receipt without replacing one left by another run.
		return os.Link(out.Name(), receipt)
	})
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
