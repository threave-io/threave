package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/agents/fake"
	"github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/scheduler"
	"github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
)

type atlasChat struct {
	Key, Title, Agent, State, Message string
	Events                            []struct {
		Type, Role string
		Status     store.EventStatus
		Payload    json.RawMessage
		CreatedAt  time.Time `json:"created_at"`
	}
}

// TestAtlasBrowser serves one offline browser exercise. The Node driver owns
// the directory, sends the shared fixture once and closes stdin on teardown.
func TestAtlasBrowser(t *testing.T) {
	dist := os.Getenv("THREAVE_ATLAS_BROWSER")
	if dist == "" {
		t.Skip("use docs/modernization/review/atlas-server.mjs")
	}
	root, err := os.Getwd()
	if err != nil || !strings.HasPrefix(filepath.Base(root), "threave-atlas-") || os.Getenv("HOME") != filepath.Join(root, "home") {
		t.Fatal("expected an isolated Atlas directory and home")
	}
	workspace := filepath.Join(root, "atlas-web")
	var fixture struct {
		Clock     time.Time
		Chats     []atlasChat
		Available bool
	}
	if err := json.NewDecoder(os.Stdin).Decode(&fixture); err != nil {
		t.Fatal(err)
	}

	ctx := context.Background()
	// Preserve the reference's relative timings during seeding. Return to a
	// real clock before any runs or HTTP server goroutines start.
	offset := time.Since(fixture.Clock)
	var clock time.Time
	db, err := store.OpenWithClock(ctx, filepath.Join(t.TempDir(), "atlas.db"), func() time.Time {
		if clock.IsZero() {
			return time.Now().UTC()
		}
		return clock
	})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	service, err := events.NewService(db)
	if err != nil {
		t.Fatal(err)
	}

	ids := map[string]string{}
	active := map[string]atlasChat{}
	for _, chat := range fixture.Chats {
		clock = chat.Events[0].CreatedAt.Add(offset)
		s, err := db.CreateSession(ctx, store.CreateSessionParams{
			Title: chat.Title, AgentType: chat.Agent, WorkspacePath: workspace, ParentSessionID: ids["lead"],
		})
		if err != nil {
			t.Fatal(err)
		}
		ids[chat.Key] = s.ID
	}
	// Give authored report links the actual child IDs before persisting the
	// parent message. Keep creation and event order deterministic.
	for _, chat := range fixture.Chats {
		s, err := db.GetSession(ctx, ids[chat.Key])
		if err != nil {
			t.Fatal(err)
		}
		if chat.Message != "" {
			active[s.ID] = chat
			continue
		}
		for _, e := range chat.Events {
			clock = e.CreatedAt.Add(offset)
			if chat.Key == "lead" && e.Type == "agent.message.completed" && strings.Contains(string(e.Payload), "/sessions/@") {
				body := string(e.Payload)
				for key, id := range ids {
					body = strings.ReplaceAll(body, "/sessions/@"+key+")", "/sessions/"+id+")")
				}
				if strings.Contains(body, "/sessions/@") {
					t.Fatal("unresolved child in Atlas report")
				}
				e.Payload = json.RawMessage(body)
			}
			if _, err := service.Append(ctx, events.AppendParams{
				SessionID: s.ID, Type: e.Type, Role: e.Role, Status: e.Status, Payload: e.Payload,
			}); err != nil {
				t.Fatal(err)
			}
		}
		status := store.SessionStatusIdle
		if chat.State == "failed" {
			status = store.SessionStatusFailed
		}
		if _, err := db.UpdateSessionStatus(ctx, store.UpdateSessionStatusParams{ID: s.ID, Status: status}); err != nil {
			t.Fatal(err)
		}
		if chat.State == "muted" {
			if _, err := service.Append(ctx, events.AppendParams{
				SessionID: s.ID, Type: "session.mute.updated", Role: "user", Status: store.EventStatusCompleted,
				Payload: json.RawMessage(`{"muted":true}`),
			}); err != nil {
				t.Fatal(err)
			}
		}
		if chat.State != "unread" {
			if _, err := db.MarkSessionsRead(ctx, s.ID, nil); err != nil {
				t.Fatal(err)
			}
		}
	}
	clock = time.Time{}
	leadID := ids["lead"]
	delete(ids, "lead")
	if leadID != "" {
		if _, err := db.UpdateSessionPin(ctx, store.UpdateSessionPinParams{ID: leadID, Pinned: true}); err != nil {
			t.Fatal(err)
		}
	}

	runs := session.NewManager()
	registry, err := agents.NewRegistry()
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"codex", "claude", "opencode", "pi", "direct"} {
		if err := registry.Register(atlasAgent{name, active, fixture.Available}); err != nil {
			t.Fatal(err)
		}
	}
	handler := NewRouter(Dependencies{
		Store: db, Events: service, Agents: registry, Runs: runs, StaticAssets: os.DirFS(dist),
		Workdir: workspace, UserHome: os.Getenv("HOME"), Schedules: scheduler.New(db, service),
	})
	defer func() {
		for id := range active {
			if runs.Active(id) {
				_ = runs.Cancel(id, session.Cancellation{Source: "test", Reason: "Atlas shutdown"})
				waitFor(t, func() bool { return !runs.Active(id) })
			}
		}
	}()
	// Route active children through the same message and request paths the
	// browser uses. A historical event alone cannot accept a decision.
	for id, chat := range active {
		body, err := json.Marshal(map[string]string{"content": chat.Message})
		if err != nil {
			t.Fatal(err)
		}
		rec := postJSON(handler, "/api/sessions/"+id+"/messages", string(body))
		if rec.Code != http.StatusAccepted {
			t.Fatalf("start %s: %s", chat.Key, rec.Body)
		}
		waitFor(t, func() bool { return hasEventType(t, ctx, db, id, chat.Events[len(chat.Events)-1].Type) })
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Browser tests do not get a shell, even via direct console URLs.
		if strings.Contains(r.URL.Path, "/console") && strings.HasPrefix(r.URL.Path, "/api/") {
			http.NotFound(w, r)
			return
		}
		handler.ServeHTTP(w, r)
	}))
	defer server.Close()
	defer server.CloseClientConnections()
	info, err := json.Marshal(map[string]any{"baseURL": server.URL, "leadID": leadID, "children": ids, "workspace": workspace})
	if err != nil {
		t.Fatal(err)
	}
	fmt.Println("ATLAS_READY", string(info))
	_, _ = io.Copy(io.Discard, os.Stdin)
}

// Use the real brokers for the two interactive examples. No command from
// the seeded log or the approval request can ever be executed.
type atlasAgent struct {
	name      string
	active    map[string]atlasChat
	available bool
}

func (a atlasAgent) Type() string { return a.name }
func (a atlasAgent) Available() error {
	if !a.available {
		return agents.ErrUnavailable
	}
	return nil
}
func (a atlasAgent) Options(context.Context) (agents.Options, error) {
	return agents.Options{Models: []agents.ModelOption{}, CollaborationModes: []agents.CollaborationModeOption{}}, nil
}
func (a atlasAgent) Skills(_ context.Context, query agents.SkillQuery) (agents.SkillCatalog, error) {
	catalog := agents.SkillCatalog{Skills: []agents.Skill{}, Errors: []agents.SkillError{}}
	if a.name == "codex" {
		for _, source := range []struct{ root, scope string }{{os.Getenv("HOME"), "user"}, {query.Workdir, "repo"}} {
			path := filepath.Join(source.root, ".agents", "skills", "audit-layout", "SKILL.md")
			if info, err := os.Stat(path); err == nil && info.Mode().IsRegular() {
				catalog.Skills = append(catalog.Skills, agents.Skill{Name: "audit-layout", Description: "Review layout", Scope: source.scope, Path: path, Enabled: true})
			}
		}
	}
	return catalog, nil
}
func (a atlasAgent) Run(ctx context.Context, in agents.AgentInput, emit agents.EmitFunc) error {
	chat, ok := a.active[in.SessionID]
	if !ok || chat.Message != in.Message {
		return fake.New().Run(ctx, in, emit)
	}
	send := func(kind, status string, payload any) error {
		return emit(ctx, agents.AgentEvent{Type: kind, Status: status, Role: "assistant", Payload: payload})
	}
	if err := send("agent.run.started", "started", map[string]string{"provider": a.name}); err != nil {
		return err
	}
	last := chat.Events[len(chat.Events)-1]
	switch chat.State {
	case "approval":
		var p agents.PermissionRequest
		if err := json.Unmarshal(last.Payload, &p); err != nil {
			return err
		}
		p.SessionID, p.CWD = in.SessionID, in.Workdir
		waiter, err := in.Permissions.OpenPermission(ctx, p)
		if err != nil {
			return err
		}
		defer waiter.Close()
		if err := send(last.Type, "started", p); err != nil {
			return err
		}
		choice, err := waiter.Wait(ctx)
		if err != nil {
			return err
		}
		return send("agent.message.completed", "completed", map[string]string{"text": "Simulated decision: " + choice.OptionID + ". No command ran."})
	case "question":
		var q struct {
			ID        string `json:"request_id"`
			Questions []agents.UserInputQuestion
		}
		if err := json.Unmarshal(last.Payload, &q); err != nil {
			return err
		}
		request := agents.UserInputRequest{SessionID: in.SessionID, RequestID: q.ID, Provider: a.name, Questions: q.Questions}
		waiter, err := in.UserInput.(agents.AsyncUserInputBroker).OpenAsyncUserInput(ctx, request,
			func(context.Context, agents.UserInputResponse) error { return nil })
		if err != nil {
			return err
		}
		defer waiter.Close()
		if err := send(last.Type, "started", map[string]any{"request_id": q.ID, "delivery": "async", "questions": q.Questions}); err != nil {
			return err
		}
	default:
		if err := send(last.Type, string(last.Status), map[string]string{"text": chat.Title}); err != nil {
			return err
		}
	}
	// An async answer clears the request, independently of run completion.
	<-ctx.Done()
	return ctx.Err()
}
