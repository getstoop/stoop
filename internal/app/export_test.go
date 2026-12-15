package app

import (
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/getstoop/stoop/internal/auth"
	"github.com/getstoop/stoop/internal/chat"
	"github.com/getstoop/stoop/internal/events"
	"github.com/getstoop/stoop/internal/realtime"
)

// NewJobsChild hands the child supervisor to the app_test package.
var NewJobsChild = newJobsChild

// Procedures hands the access rules to the app_test package.
var Procedures = procedures

// VoiceAccessOn hands the voice check's rule for who may be in a room,
// over chat and auth on pool, to the app_test package.
func VoiceAccessOn(pool *pgxpool.Pool) realtime.VoiceAccess {
	authSvc := auth.New(pool, auth.Options{Procedures: procedures})
	return voiceAccess{chat: chat.New(pool, events.NewInProcBus(), userDirectory{authSvc}), auth: authSvc}
}
