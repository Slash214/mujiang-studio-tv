package handler

import (
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/kernel"
	localproject "infinite-canvas/backend/internal/project"
)

// The account credential belongs to the owner UI. External business principals
// cannot use it, even when they have write access to the workspace.
func registerElevenLabsVoiceRoutes(r *gin.RouterGroup, owners workspaceOwners, projects *localproject.Service, verify localproject.AccountVoiceVerifier, lib *elevenlabs.Library, store localproject.VoiceAudioStore) {
	group := r.Group("/voice-profiles/elevenlabs")
	group.Use(func(c *gin.Context) {
		_, external := externalBusiness(c)
		if external || strings.TrimSpace(c.GetHeader("X-Beeftv-Client")) != "" || !trustedDesktopUI(c) {
			c.Abort()
			fail(c, http.StatusForbidden, kernel.Forbidden("仅当前本机工作区界面可管理 ElevenLabs 音色"))
			return
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10)
		c.Next()
	})
	registerElevenLabsLibrary(group, owners, projects, lib, store)
	group.POST("/verify", func(c *gin.Context) {
		if _, err := currentUser(c, owners); err != nil {
			failService(c, err)
			return
		}
		var req struct {
			VoiceIDs []string `json:"voiceIds"`
		}
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, kernel.BadAuthRequest("音色核验参数无效"))
			return
		}
		ids, err := verify(c.Request.Context(), req.VoiceIDs)
		if err != nil {
			failService(c, err)
			return
		}
		if ids == nil {
			ids = []string{}
		}
		ok(c, gin.H{"verifiedVoiceIds": ids})
	})
	group.POST("", func(c *gin.Context) {
		owner, err := currentUser(c, owners)
		if err != nil {
			failService(c, err)
			return
		}
		var req localproject.CreateElevenLabsVoiceRequest
		if err := c.ShouldBindJSON(&req); err != nil {
			fail(c, http.StatusBadRequest, kernel.BadAuthRequest("创建音色档案参数无效"))
			return
		}
		profile, err := projects.ImportAccountVoice(c.Request.Context(), owner.ID, req, lib, store)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, gin.H{"profile": profile})
	})
}
