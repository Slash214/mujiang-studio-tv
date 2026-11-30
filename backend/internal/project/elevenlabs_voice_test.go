package project

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"

	"infinite-canvas/backend/internal/model"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
)

func TestCreateElevenLabsVoiceIsVerifiedAndOwnerScoped(t *testing.T) {
	svc, db := newTestService(t, nil)
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatal(err)
	}
	sqlDB.SetMaxOpenConns(1)
	defer sqlDB.Close()
	const voiceID = "AAAAAAAAAAAAAAAAAAAA"
	req := CreateElevenLabsVoiceRequest{VoiceID: voiceID, Name: "演员甲"}
	var count atomic.Int32
	var active atomic.Bool
	verify := func(_ context.Context, ids []string) ([]string, error) {
		count.Add(1)
		if len(ids) != 1 || ids[0] != voiceID {
			return nil, errors.New("unexpected candidate")
		}
		if !active.Load() {
			return []string{}, nil
		}
		return []string{voiceID}, nil
	}
	if _, err := svc.CreateElevenLabsVoice(context.Background(), "owner", req, verify); err == nil {
		t.Fatal("unverified voice accepted")
	}
	if _, err := svc.CreateElevenLabsVoice(context.Background(), "owner", req, func(context.Context, []string) ([]string, error) { return nil, errors.New("upstream offline") }); err == nil {
		t.Fatal("upstream error ignored")
	}
	var n int64
	if err := db.Model(&model.VoiceProfile{}).Count(&n).Error; err != nil || n != 0 {
		t.Fatalf("verification failure stored %d profiles: %v", n, err)
	}
	active.Store(true)
	const workers = 8
	results := make([]VoiceProfileSummary, workers)
	errs := make([]error, workers)
	var wg sync.WaitGroup
	for i := range results {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			results[i], errs[i] = svc.CreateElevenLabsVoice(context.Background(), "owner", req, verify)
		}(i)
	}
	wg.Wait()
	for i, v := range results {
		if errs[i] != nil || v.ID == "" || v.ID != results[0].ID || v.Provider != elevenlabs.ChannelID || v.VoiceKey != voiceID || v.Language != "zh" || len(v.CompatibleModels) != 1 || v.CompatibleModels[0] != "eleven_multilingual_v2" {
			t.Fatalf("result[%d] = %+v, %v", i, v, errs[i])
		}
	}
	if count.Load() != workers+1 {
		t.Fatalf("verification calls %d", count.Load())
	}
	other, err := svc.CreateElevenLabsVoice(context.Background(), "another", req, verify)
	if err != nil || other.ID == results[0].ID {
		t.Fatalf("cross-owner collision: %+v, %v", other, err)
	}
	active.Store(false)
	if _, err := svc.CreateElevenLabsVoice(context.Background(), "owner", req, verify); err == nil {
		t.Fatal("revoked voice still reused without revalidation")
	}
	if err := db.Model(&model.VoiceProfile{}).Count(&n).Error; err != nil || n != 2 {
		t.Fatalf("stored %d profiles: %v", n, err)
	}
}
