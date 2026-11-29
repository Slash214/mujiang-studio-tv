// Isolated upstream handler for the backfill. Build via build_copy_api.py.
package main

import (
	"context"
	"encoding/json"
	"infinite-canvas/backend/internal/bootstrap"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
)

func main() {
	if len(os.Args) != 2 {
		log.Fatal("expected private staging directory")
	}
	dir := os.Args[1]
	// Only directories explicitly prepared by the caller can be opened.
	if _, err := os.Stat(filepath.Join(dir, ".m13-staging")); err != nil {
		log.Fatal(err)
	}
	ctx := context.Background()
	runtime, err := bootstrap.Open(ctx, bootstrap.Config{Profile: bootstrap.ProfileDesktop,
		DataDir: dir, AutoMigrate: true})
	if err != nil {
		log.Fatal(err)
	}
	defer runtime.Close(ctx)
	// Runtime.Start would also start task workers and background recovery.
	server := httptest.NewServer(runtime.Handler())
	defer server.Close()
	session, err := os.OpenFile(filepath.Join(dir, ".m13-session"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		log.Fatal(err)
	}
	err = json.NewEncoder(session).Encode(map[string]string{"url": server.URL, "token": runtime.LaunchToken()})
	if err != nil {
		log.Fatal(err)
	}
	session.Close()
	defer os.Remove(session.Name())
	var stop [1]byte
	os.Stdin.Read(stop[:])
}
