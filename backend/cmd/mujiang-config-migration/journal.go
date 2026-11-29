package main

import (
	"database/sql"
	"encoding/json"

	"infinite-canvas/backend/internal/localcrypto"
	"infinite-canvas/backend/internal/workspace"
)

type query interface{ QueryRow(string, ...any) *sql.Row }

func phase(q query) (string, error) {
	var n int
	if err := q.QueryRow("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='mujiang_comfyui_migration'").Scan(&n); err != nil || n == 0 {
		return "", err
	}
	var stage string
	err := q.QueryRow("SELECT phase FROM mujiang_comfyui_migration WHERE id=1").Scan(&stage)
	return stage, err
}

type original struct {
	row
	Before string
}
type journal struct {
	Plan preview
	Rows []original
}

func current(q query, id string) (string, int64, error) {
	var payload string
	var rev int64
	err := q.QueryRow("SELECT payload_json,revision FROM canvas_projects WHERE id=?", id).Scan(&payload, &rev)
	return payload, rev, err
}
func prepare(tx *sql.Tx, store *workspace.ProviderConfig, root string, req request) error {
	p, _, err := snapshot(store)
	if err != nil {
		return err
	}
	if configHash(req.Config) != configHash(p) {
		return conflict
	}
	j := journal{Plan: p}
	seen := map[string]bool{}
	for _, r := range req.Rows {
		raw, v, err := current(tx, r.ID)
		if err != nil {
			return err
		}
		if seen[r.ID] || v != r.Revision || hash([]byte(raw)) != r.BeforeHash {
			return conflict
		}
		seen[r.ID] = true
		j.Rows = append(j.Rows, original{r, raw})
	}
	b, err := json.Marshal(j)
	if err != nil {
		return err
	}
	sealed, err := localcrypto.Encrypt(root, string(b))
	if err != nil {
		return err
	}
	_, err = tx.Exec("CREATE TABLE IF NOT EXISTS mujiang_comfyui_migration (id INTEGER PRIMARY KEY CHECK(id=1), phase TEXT NOT NULL, journal TEXT NOT NULL)")
	if err != nil {
		return err
	}
	_, err = tx.Exec("INSERT OR REPLACE INTO mujiang_comfyui_migration VALUES (1,'pending',?)", sealed)
	return err
}
func readJournal(tx *sql.Tx, root string) (journal, error) {
	var j journal
	var sealed string
	if err := tx.QueryRow("SELECT journal FROM mujiang_comfyui_migration WHERE id=1").Scan(&sealed); err != nil {
		return j, err
	}
	raw, err := localcrypto.Decrypt(root, sealed)
	if err != nil {
		return j, err
	}
	err = json.Unmarshal([]byte(raw), &j)
	return j, err
}
func move(db *sql.DB, store *workspace.ProviderConfig, root, op string) (result, error) {
	var out result
	tx, err := db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	stage, err := phase(tx)
	if err != nil {
		return out, err
	}
	j, err := readJournal(tx, root)
	if err != nil {
		return out, err
	}
	undo := op == "rollback"
	if !undo && stage != "pending" && stage != "applied" {
		return out, conflict
	}
	// An interruption can leave only the config save committed. Canvas writes
	// and the final phase always commit together in this transaction.
	for _, rec := range j.Rows {
		raw, rev, err := current(tx, rec.ID)
		if err != nil {
			return out, err
		}
		persistedAfter := stage == "applied" || stage == "undo-applied"
		expected, target := rec.Before, rec.After
		expectedRevision, targetRevision := rec.Revision, rec.Revision+1
		if persistedAfter {
			expected, expectedRevision = rec.After, rec.Revision+1
		}
		if raw != expected || rev != expectedRevision {
			return out, conflict
		}
		if undo {
			target, targetRevision = rec.Before, rec.Revision
		}
		if targetRevision == rev {
			continue
		}
		if _, err = tx.Exec("UPDATE canvas_projects SET payload_json=?,revision=? WHERE id=?", target, targetRevision, rec.ID); err != nil {
			return out, err
		}
		out.ChangedCanvases++
	}
	out.ChangedChannels, err = changeConfig(store, j.Plan, stage, undo)
	if err != nil {
		return out, err
	}
	out.Phase = "applied"
	if undo {
		out.Phase = "rolled"
	}
	if _, err = tx.Exec("UPDATE mujiang_comfyui_migration SET phase=? WHERE id=1", out.Phase); err != nil {
		return out, err
	}
	return out, tx.Commit()
}
func changeConfig(store *workspace.ProviderConfig, p preview, stage string, undo bool) (int, error) {
	cfg, rev, err := store.ReadRedactedStoredModelConfig()
	if err != nil {
		return 0, err
	}
	h := configHash(cfg)
	// A file CAS can commit just before the SQLite transaction is interrupted.
	// The journal direction, hash and monotonic revision distinguish those retries.
	switch {
	case rev == p.Revision && h == p.BeforeHash:
		if p.BeforeHash == p.AfterHash {
			return 0, nil
		}
		if stage == "applied" || stage == "undo-applied" {
			return 0, conflict
		}
		if undo {
			return 0, nil
		}
		var next preview
		next, cfg, err = snapshot(store)
		if err != nil {
			return 0, err
		}
		if configHash(next) != configHash(p) {
			return 0, conflict
		}
	case rev == p.Revision+1 && h == p.AfterHash && p.BeforeHash != p.AfterHash:
		if stage == "rolled" {
			return 0, conflict
		}
		if !undo {
			return 0, nil
		}
		if err = undoExtensions(cfg, p); err != nil {
			return 0, err
		}
	case undo && rev == p.Revision+2 && h == p.BeforeHash && p.BeforeHash != p.AfterHash:
		return 0, nil
	default:
		return 0, conflict
	}
	body, err := json.Marshal(cfg)
	if err != nil {
		return 0, err
	}
	savedRev, err := store.SaveLocalModelConfigRevision(body, rev)
	if err != nil {
		return 0, err
	}
	if savedRev != rev+1 {
		return 0, conflict
	}
	return 1, nil
}
func undoExtensions(cfg map[string]any, p preview) error {
	obj := cfg
	if !p.Create {
		obj = nil
		channels, _ := cfg["channels"].([]any)
		for _, v := range channels {
			c, _ := v.(map[string]any)
			if c["id"] == workspace.MujiangComfyUIChannelID {
				obj = c
				break
			}
		}
		if obj == nil {
			return conflict
		}
	}
	for key, s := range p.Delta {
		values, ok := obj[key].([]any)
		if !ok || s.Length < 0 || len(values) < s.Length {
			return conflict
		}
		switch {
		case !s.Present:
			delete(obj, key)
		case s.Null:
			obj[key] = nil
		default:
			obj[key] = values[:s.Length]
		}
	}
	if configHash(cfg) != p.BeforeHash {
		return conflict
	}
	return nil
}

func transition(db *sql.DB, store *workspace.ProviderConfig, root, op string, req request) (result, error) {
	var out result
	tx, err := db.Begin()
	if err != nil {
		return out, err
	}
	defer tx.Rollback()
	stage, err := phase(tx)
	if err != nil {
		return out, err
	}
	if op == "apply" && (stage == "" || stage == "rolled") {
		if len(req.Rows) == 0 && req.Config.BeforeHash == req.Config.AfterHash {
			p, _, err := snapshot(store)
			if err != nil {
				return out, err
			}
			if configHash(p) != configHash(req.Config) {
				return out, conflict
			}
			out.Phase = stage
			return out, nil
		}
		if err = prepare(tx, store, root, req); err != nil {
			return out, err
		}
	} else if op == "rollback" && stage == "" {
		return out, nil
	} else if op == "rollback" && (stage == "pending" || stage == "applied") {
		// Persist direction before reversing a config that may already have committed.
		if _, err = tx.Exec("UPDATE mujiang_comfyui_migration SET phase=? WHERE id=1", "undo-"+stage); err != nil {
			return out, err
		}
	}
	if err = tx.Commit(); err != nil {
		return out, err
	}
	return move(db, store, root, op)
}
