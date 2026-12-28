package httpapi

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/agents/fake"
	eventservice "github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/hosting"
	"github.com/threave-io/threave/internal/scheduler"
	runcontrol "github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
)

func TestArchiveChildRejectsIneligibleRequests(t *testing.T) {
	ctx := context.Background()
	for _, name := range []string{"malformed", "missing child id", "omitted sequence", "null sequence", "negative sequence", "missing parent", "missing child", "self", "unrelated", "moved", "archived", "running", "input", "permission", "stale", "descendants", "archived intermediary", "unsupported"} {
		t.Run(name, func(t *testing.T) {
			db, events, _, _ := newIntegrationAPI(t, ctx, fake.New())
			parent := createIntegrationSession(t, ctx, db)
			child := createArchiveChild(t, db, parent.ID)
			host := archiveTestHost(child.ID)
			schedules := scheduler.New(db, events)
			var backend Store = db
			path := "/api/sessions/" + parent.ID + "/archive-child"
			body := archiveChildBody(child.ID, 0)
			want := http.StatusConflict
			existingArchive := false
			switch name {
			case "malformed":
				body, want = "{", http.StatusBadRequest
			case "missing child id":
				body, want = `{"expected_last_event_seq":0}`, http.StatusBadRequest
			case "omitted sequence":
				body, want = fmt.Sprintf(`{"child_session_id":%q}`, child.ID), http.StatusBadRequest
			case "null sequence":
				body, want = fmt.Sprintf(`{"child_session_id":%q,"expected_last_event_seq":null}`, child.ID), http.StatusBadRequest
			case "negative sequence":
				body, want = archiveChildBody(child.ID, -1), http.StatusBadRequest
			case "missing parent":
				path, want = "/api/sessions/missing/archive-child", http.StatusNotFound
			case "missing child":
				body, want = archiveChildBody("missing", 0), http.StatusNotFound
			case "self":
				body, want = archiveChildBody(parent.ID, 0), http.StatusBadRequest
			case "unrelated":
				body = archiveChildBody(createIntegrationSession(t, ctx, db).ID, 0)
			case "moved":
				other := createIntegrationSession(t, ctx, db)
				_, err := db.UpdateSessionParent(ctx, store.UpdateSessionParentParams{ID: child.ID, ParentSessionID: other.ID})
				if err != nil {
					t.Fatal(err)
				}
			case "archived":
				if _, err := db.ArchiveSession(ctx, store.ArchiveSessionParams{ID: child.ID}); err != nil {
					t.Fatal(err)
				}
				existingArchive = true
			case "running":
				if _, err := db.UpdateSessionStatus(ctx, store.UpdateSessionStatusParams{ID: child.ID, Status: store.SessionStatusRunning}); err != nil {
					t.Fatal(err)
				}
			case "input", "permission":
				event := appendArchiveTestEvent(t, events, child.ID, "agent."+name+".requested")
				body = archiveChildBody(child.ID, event.Seq)
			case "stale":
				appendArchiveTestEvent(t, events, child.ID, "user.message")
			case "descendants":
				createArchiveChild(t, db, child.ID)
			case "archived intermediary":
				intermediary := createArchiveChild(t, db, child.ID)
				createArchiveChild(t, db, intermediary.ID)
				if _, err := db.ArchiveSession(ctx, store.ArchiveSessionParams{ID: intermediary.ID}); err != nil {
					t.Fatal(err)
				}
			case "unsupported":
				backend, want = struct{ Store }{db}, http.StatusNotImplemented
			}

			before := loadArchiveTestSession(t, db, child.ID)
			handler := archiveTestRouter(t, backend, events, schedules, host)
			rec := postJSON(handler, path, body)
			if rec.Code != want {
				t.Fatalf("archive child: got %d, want %d: %s", rec.Code, want, rec.Body)
			}
			after := loadArchiveTestSession(t, db, child.ID)
			if (after.ArchivedAt != nil) != existingArchive || after.LastEventSeq != before.LastEventSeq || host.stopCalls != 0 {
				t.Fatalf("rejected archive changed child: archived=%v seq=%d preview stops=%d", after.ArchivedAt, after.LastEventSeq, host.stopCalls)
			}
		})
	}
}

func TestArchiveChildSuccessAndPreviewFailure(t *testing.T) {
	for _, failPreview := range []bool{false, true} {
		t.Run(fmt.Sprintf("preview_failure=%t", failPreview), func(t *testing.T) {
			ctx := context.Background()
			db, events, _, _ := newIntegrationAPI(t, ctx, fake.New())
			parent := createIntegrationSession(t, ctx, db)
			child := createArchiveChild(t, db, parent.ID)
			sibling := createArchiveChild(t, db, parent.ID)
			descendant := createArchiveChild(t, db, child.ID)
			if _, err := db.ArchiveSession(ctx, store.ArchiveSessionParams{ID: descendant.ID}); err != nil {
				t.Fatal(err)
			}
			if _, err := db.UpdateSessionPin(ctx, store.UpdateSessionPinParams{ID: child.ID, Pinned: true}); err != nil {
				t.Fatal(err)
			}
			next := time.Now().Add(time.Hour)
			schedule, err := db.CreateSchedule(ctx, store.CreateScheduleParams{
				SessionID: child.ID, Prompt: "Check progress", Cadence: []byte(`{"kind":"daily","time":"09:00"}`),
				Timezone: "UTC", Enabled: true, NextRunAt: &next,
			})
			if err != nil {
				t.Fatal(err)
			}
			occurrence, err := db.MaterializeScheduleOccurrence(ctx, store.MaterializeScheduleOccurrenceParams{
				ScheduleID: schedule.ID, SessionID: child.ID, Trigger: "manual", ScheduledFor: next,
			})
			if err != nil {
				t.Fatal(err)
			}

			host := &archiveEventHost{fakeHostingManager: archiveTestHost(child.ID)}
			host.onWait = func() error {
				appendArchiveTestEvent(t, events, child.ID, "host.runtime.stopped")
				if failPreview {
					return errors.New("preview wait failed")
				}
				return nil
			}
			handler := archiveTestRouter(t, db, events, scheduler.New(db, events), host)
			path := "/api/sessions/" + parent.ID + "/archive-child"
			rec := postJSON(handler, path, archiveChildBody(child.ID, 0))
			if failPreview {
				if rec.Code != http.StatusInternalServerError || !strings.Contains(rec.Body.String(), "was archived and unpinned") ||
					!strings.Contains(rec.Body.String(), "Failed to confirm hosted preview shutdown") || !strings.Contains(rec.Body.String(), "Schedules were paused") {
					t.Fatalf("expected partial-effects disclosure, got %d: %s", rec.Code, rec.Body)
				}
			} else {
				if rec.Code != http.StatusOK {
					t.Fatalf("archive child: %d: %s", rec.Code, rec.Body)
				}
				var response sessionResponse
				decodeJSON(t, rec, &response)
				if response.ID != child.ID || response.ArchivedAt == nil || response.PinnedAt != nil || response.LastEventSeq != 3 {
					t.Fatalf("unexpected archive response: %+v", response)
				}
			}
			if archived := loadArchiveTestSession(t, db, child.ID); archived.ArchivedAt == nil || archived.PinnedAt != nil || host.stopCalls != 1 {
				t.Fatalf("archive effects missing: archived=%v pinned=%v preview stops=%d", archived.ArchivedAt, archived.PinnedAt, host.stopCalls)
			}
			schedule, err = db.GetSchedule(ctx, child.ID, schedule.ID)
			if err != nil || schedule.Enabled || schedule.NextRunAt != nil {
				t.Fatalf("schedule was not paused: %+v, %v", schedule, err)
			}
			occurrence, err = db.GetScheduleOccurrence(ctx, occurrence.ID)
			if err != nil || occurrence.Status != "cancelled" {
				t.Fatalf("scheduled occurrence was not cancelled: %+v, %v", occurrence, err)
			}
			assertEventTypes(t, listIntegrationEvents(t, ctx, db, child.ID), []string{"host.runtime.stopped", "schedule.archived", "session.archived"})
			for _, unaffected := range []store.Session{parent, sibling, descendant} {
				got := loadArchiveTestSession(t, db, unaffected.ID)
				if (got.ArchivedAt != nil) != (unaffected.ID == descendant.ID) || got.LastEventSeq != 0 {
					t.Fatalf("archive changed another session: %+v", got)
				}
			}
		})
	}
}

func TestArchiveChildRechecksRaceBeforeEffects(t *testing.T) {
	ctx := context.Background()
	db, events, _, _ := newIntegrationAPI(t, ctx, fake.New())
	parent := createIntegrationSession(t, ctx, db)
	child := createArchiveChild(t, db, parent.ID)
	host := archiveTestHost(child.ID)
	backend := &archiveRaceStore{Store: db, sessionChildrenStore: db, archive: func(ctx context.Context, params store.ArchiveChildSessionParams) (time.Time, error) {
		appendArchiveTestEvent(t, events, child.ID, "user.message")
		return db.ArchiveChildSession(ctx, params)
	}}
	handler := archiveTestRouter(t, backend, events, scheduler.New(db, events), host)
	rec := postJSON(handler, "/api/sessions/"+parent.ID+"/archive-child", archiveChildBody(child.ID, 0))
	if rec.Code != http.StatusConflict {
		t.Fatalf("expected race conflict, got %d: %s", rec.Code, rec.Body)
	}
	if got := loadArchiveTestSession(t, db, child.ID); got.ArchivedAt != nil || host.stopCalls != 0 {
		t.Fatalf("race archive caused side effects: archived=%v preview stops=%d", got.ArchivedAt, host.stopCalls)
	}
	assertEventTypes(t, listIntegrationEvents(t, ctx, db, child.ID), []string{"user.message"})
}

type archiveRaceStore struct {
	Store
	sessionChildrenStore
	archive func(context.Context, store.ArchiveChildSessionParams) (time.Time, error)
}

func (s *archiveRaceStore) ArchiveChildSession(ctx context.Context, params store.ArchiveChildSessionParams) (time.Time, error) {
	return s.archive(ctx, params)
}

type archiveEventHost struct {
	*fakeHostingManager
	onWait func() error
}

func (h *archiveEventHost) Wait(ctx context.Context, sessionID string) (hosting.Snapshot, error) {
	snapshot, err := h.fakeHostingManager.Wait(ctx, sessionID)
	if err != nil {
		return snapshot, err
	}
	return snapshot, h.onWait()
}

func archiveTestRouter(t *testing.T, db Store, events *eventservice.Service, schedules *scheduler.Service, host HostingManager) http.Handler {
	t.Helper()
	registry, err := agents.NewRegistry(fake.New())
	if err != nil {
		t.Fatal(err)
	}
	return NewRouter(Dependencies{Store: db, Events: events, Agents: registry, Runs: runcontrol.NewManager(), Schedules: schedules, Hosting: host})
}

func archiveTestHost(childID string) *fakeHostingManager {
	host := newFakeHostingManager()
	host.snapshot = hosting.Snapshot{SessionID: childID, Runtime: hosting.RuntimeInfo{Status: hosting.StatusRunning}}
	return host
}

func archiveChildBody(childID string, seq int64) string {
	return fmt.Sprintf(`{"child_session_id":%q,"expected_last_event_seq":%d}`, childID, seq)
}

func createArchiveChild(t *testing.T, db *store.Store, parentID string) store.Session {
	t.Helper()
	child, err := db.CreateSession(context.Background(), store.CreateSessionParams{AgentType: fake.Type, ParentSessionID: parentID})
	if err != nil {
		t.Fatal(err)
	}
	return child
}

func loadArchiveTestSession(t *testing.T, db *store.Store, sessionID string) store.Session {
	t.Helper()
	session, err := db.GetSession(context.Background(), sessionID)
	if err != nil {
		t.Fatal(err)
	}
	return session
}

func appendArchiveTestEvent(t *testing.T, events *eventservice.Service, sessionID, eventType string) store.Event {
	t.Helper()
	event, err := events.Append(context.Background(), eventservice.AppendParams{
		SessionID: sessionID, Type: eventType, Role: "system", Status: store.EventStatusCompleted,
		Payload: []byte(`{"request_id":"archive-test"}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	return event
}
