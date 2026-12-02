package handler

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/model"
)

type elevenVoiceTestOwner struct{ ownerErr error }

func (o elevenVoiceTestOwner) LocalWorkspaceOwner() (*model.User, error) {
	if o.ownerErr != nil {
		return nil, o.ownerErr
	}
	return &model.User{ID: "workspace-owner"}, nil
}
func (o elevenVoiceTestOwner) WorkspaceOwner(string) (*model.User, error) {
	return o.LocalWorkspaceOwner()
}

func TestElevenLabsVoiceEndpointsOnlyAllowTrustedOwnerUI(t *testing.T) {
	gin.SetMode(gin.TestMode)
	paths := []string{"/voice-profiles/elevenlabs", "/voice-profiles/elevenlabs/verify"}
	for _, path := range paths {
		if businessRouteAllowed("POST", path) {
			t.Fatal("external business catalog exposes " + path)
		}
	}
	calls := 0
	run := func(path, body string, trusted, external, client bool, ownerErr error) *httptest.ResponseRecorder {
		t.Helper()
		engine := gin.New()
		engine.Use(RuntimeDependenciesMiddleware(RuntimeDependencies{DesktopTrust: func(*http.Request) bool { return trusted }}))
		registerElevenLabsVoiceRoutes(engine.Group("/api"), elevenVoiceTestOwner{ownerErr}, nil, func(ctx context.Context, ids []string) ([]string, error) { calls++; return nil, nil }, nil, nil)
		req := httptest.NewRequest("POST", "http://127.0.0.1:18081/api"+path, strings.NewReader(body))
		req.RemoteAddr = "127.0.0.1:13001"
		req.Header.Set("Content-Type", "application/json")
		if client {
			req.Header.Set("X-Beeftv-Client", "external")
		}
		if external {
			req = WithExternalBusinessPrincipal(req, false)
		}
		w := httptest.NewRecorder()
		engine.ServeHTTP(w, req)
		return w
	}
	for _, p := range paths {
		for _, perm := range [][3]bool{{false, false, false}, {true, true, false}, {true, false, true}} {
			if w := run(p, "{}", perm[0], perm[1], perm[2], nil); w.Code != http.StatusForbidden {
				t.Fatalf("%s should deny principal: %d", p, w.Code)
			}
		}
		if w := run(p, "{}", true, false, false, errors.New("workspace unavailable")); w.Code == http.StatusOK {
			t.Fatal("accepted an invalid current owner")
		}
	}
	if calls != 0 {
		t.Fatal("forbidden requests performed account verification")
	}
	w := run(paths[1], `{"voiceIds":["AAAAAAAAAAAAAAAAAAAA"]}`, true, false, false, nil)
	if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), `"verifiedVoiceIds":[]`) || calls != 1 {
		t.Fatalf("owner verification: %d %s", w.Code, w.Body.String())
	}
}
