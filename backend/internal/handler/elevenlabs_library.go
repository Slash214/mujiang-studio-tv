package handler

import (
	"github.com/gin-gonic/gin"
	"infinite-canvas/backend/internal/kernel"
	"infinite-canvas/backend/internal/mujiang/elevenlabs"
	localproject "infinite-canvas/backend/internal/project"
)

func registerElevenLabsLibrary(group *gin.RouterGroup, owners workspaceOwners, projects *localproject.Service, lib *elevenlabs.Library, store localproject.VoiceAudioStore) {
	group.GET("/account-voices", func(c *gin.Context) {
		if _, err := currentUser(c, owners); err != nil {
			failService(c, err)
			return
		}
		page, err := lib.List(c.Request.Context(), c.Query("search"), c.Query("pageToken"))
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, page)
	})
	group.POST("/design", func(c *gin.Context) {
		owner, err := currentUser(c, owners)
		if err != nil {
			failService(c, err)
			return
		}
		var input elevenlabs.DesignRequest
		if c.ShouldBindJSON(&input) != nil {
			failService(c, kernel.BadAuthRequest("音色设计参数无效"))
			return
		}
		previews, err := projects.DesignElevenLabsVoice(c.Request.Context(), owner.ID, input, lib, store)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, previews)
	})
	group.POST("/design/save", func(c *gin.Context) {
		owner, err := currentUser(c, owners)
		if err != nil {
			failService(c, err)
			return
		}
		var input localproject.SaveDesignRequest
		if c.ShouldBindJSON(&input) != nil {
			failService(c, kernel.BadAuthRequest("音色保存参数无效"))
			return
		}
		saved, err := projects.SaveElevenLabsDesign(c.Request.Context(), owner.ID, input, lib)
		if err != nil {
			failService(c, err)
			return
		}
		ok(c, saved)
	})
}
