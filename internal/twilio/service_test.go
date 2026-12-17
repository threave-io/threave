package twilio

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"unicode/utf16"

	"github.com/threave-io/threave/internal/store"
)

const secondConversation = "CHbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

type serviceFixture struct {
	t       *testing.T
	ctx     context.Context
	db      *store.Store
	path    string
	service *Service
	config  Config
	parent  store.Session
	queued  []store.QueuedMessage
	sent    []string
	sids    []string
}

func newServiceFixture(t *testing.T) *serviceFixture {
	t.Helper()
	f := &serviceFixture{t: t, ctx: context.Background(), path: filepath.Join(t.TempDir(), "twilio.db"), config: providerFixtureConfig()}
	f.config.AllowedConversations[secondConversation] = fixtureSender
	f.open()
	t.Cleanup(func() { f.db.Close() })
	f.parent = f.session()
	return f
}

func (f *serviceFixture) open() {
	f.t.Helper()
	db, err := store.Open(f.ctx, f.path)
	if err != nil {
		f.t.Fatal(err)
	}
	f.db = db
	f.service = New(f.ctx, db, 5)
	f.service.load = func(string) (Config, error) { return f.config, nil }
	f.service.direct = func(Config, context.Context, string) error { return nil }
	f.service.send = func(_ Config, _ context.Context, sid, body string) (string, error) {
		f.sids = append(f.sids, sid)
		f.sent = append(f.sent, body)
		return fixtureMessage, nil
	}
	f.service.SetDispatch(func(q store.QueuedMessage) error {
		claimed, err := f.db.ClaimTwilioQueuedMessage(f.ctx, q.SessionID, q.ID)
		if err != nil {
			return err
		}
		f.queued = append(f.queued, claimed)
		f.event(q.SessionID, "user.message.completed", "user", map[string]string{
			"twilio_inbound": q.SourceID, "run_trigger": "twilio", "run_id": q.ID,
		})
		_, err = f.db.MarkQueuedMessageSent(f.ctx, store.QueueMessageIDParams{ID: q.ID, SessionID: q.SessionID})
		return err
	})
	f.service.available.Store(true)
}

func (f *serviceFixture) session() store.Session {
	f.t.Helper()
	session, err := f.db.CreateSession(f.ctx, store.CreateSessionParams{
		AgentType: "codex", WorkspacePath: "/synthetic/workspace",
		AgentOptions: json.RawMessage(`{"model":"synthetic","delegation":{"mode":"disabled"}}`),
	})
	if err != nil {
		f.t.Fatal(err)
	}
	return session
}

func (f *serviceFixture) manage(action string) Status {
	f.t.Helper()
	status, err := f.service.ManageChannel(f.ctx, f.parent.ID, action, "private")
	if err != nil {
		f.t.Fatalf("%s: %v", action, err)
	}
	return status.(Status)
}

func (f *serviceFixture) receive(conversationSID string, fixtureNumber string, signed bool) int {
	f.t.Helper()
	form := providerFixtureForm()
	form.Set("ConversationSid", conversationSID)
	form.Set("MessageSid", "IM"+strings.Repeat(fixtureNumber, 32))
	form.Set("Body", "/clear")
	signature := "invalid"
	if signed {
		signature = providerFixtureSignature(fixturePublicURL, form)
	}
	r := providerFixtureRequest("/twilio/private", form.Encode(), signature)
	w := httptest.NewRecorder()
	f.service.webhookHandler().ServeHTTP(w, r)
	return w.Code
}

func (f *serviceFixture) expectReceive(conversationSID, fixtureNumber string) {
	f.t.Helper()
	if code := f.receive(conversationSID, fixtureNumber, true); code != http.StatusNoContent {
		f.t.Fatalf("webhook status = %d, want 204", code)
	}
}

func (f *serviceFixture) step() {
	f.t.Helper()
	if err := f.service.processWork(f.ctx); err != nil {
		f.t.Fatal(err)
	}
}

func (f *serviceFixture) event(sessionID, kind, role string, payload map[string]string) {
	f.t.Helper()
	data, err := json.Marshal(payload)
	if err != nil {
		f.t.Fatal(err)
	}
	_, err = f.db.AppendEvent(f.ctx, store.AppendEventParams{
		SessionID: sessionID, Type: kind, Role: role, Status: store.EventStatusCompleted, Payload: data,
	})
	if err != nil {
		f.t.Fatal(err)
	}
}

func (f *serviceFixture) finish(q store.QueuedMessage, text string, success bool) {
	f.t.Helper()
	f.event(q.SessionID, "agent.message.completed", "assistant", map[string]string{"run_id": q.ID, "text": "Earlier commentary"})
	f.event(q.SessionID, "agent.message.completed", "assistant", map[string]string{"run_id": q.ID, "text": text})
	kind := "agent.run.failed"
	if success {
		kind = "agent.run.completed"
	}
	f.event(q.SessionID, "agent.message.completed", "assistant", map[string]string{"run_id": q.ID, "text": "Subagent output", "parent_tool_use_id": "tool_1"})
	f.event(q.SessionID, "agent.message.completed", "assistant", map[string]string{"run_id": q.ID, "text": "Explicit commentary", "phase": "commentary"})
	f.event(q.SessionID, kind, "assistant", map[string]string{"run_id": q.ID})
	f.event(q.SessionID, "agent.message.completed", "assistant", map[string]string{"run_id": "ordinary-web-run", "text": "Private web response"})
	f.event(q.SessionID, "agent.run.completed", "assistant", map[string]string{"run_id": "ordinary-web-run"})
}

func TestTwilioDurableSignedIngressAndExactFinalReply(t *testing.T) {
	f := newServiceFixture(t)
	if status := f.manage("connect"); status.State != "connected" || status.Conversations != 2 {
		t.Fatalf("connect = %+v", status)
	}
	if code := f.receive(fixtureConversation, "b", false); code != http.StatusForbidden {
		t.Fatalf("invalid signature status = %d", code)
	}
	for range 2 {
		f.expectReceive(fixtureConversation, "a")
	}
	if status := f.manage(""); status.Pending != 1 || status.LastReceived == 0 || len(f.queued) != 0 {
		t.Fatalf("webhook should commit once before dispatch, status = %+v", status)
	}
	if err := f.db.Close(); err != nil {
		t.Fatal(err)
	}
	f.open()
	f.step()
	if len(f.queued) != 1 {
		t.Fatalf("queued = %d after database reopen", len(f.queued))
	}
	q := f.queued[0]
	child, err := f.db.GetSession(f.ctx, q.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if child.Title != fixtureSender || child.ParentSessionID != f.parent.ID || child.AgentType != f.parent.AgentType ||
		child.WorkspacePath != f.parent.WorkspacePath || string(child.AgentOptions) != string(f.parent.AgentOptions) ||
		child.ProviderSessionID != "" || child.LineageDepth != 1 {
		t.Fatalf("child settings = %+v", child)
	}
	if q.SourceKind != "twilio" || !strings.HasPrefix(q.SourceID, "sms_") || q.Content != "/clear" {
		t.Fatalf("queued source = %+v", q)
	}

	f.finish(q, "Final reply", true)
	// A subsequent web run must not hold the already completed SMS reply.
	if _, err := f.db.UpdateSessionStatus(f.ctx, store.UpdateSessionStatusParams{ID: q.SessionID, Status: store.SessionStatusRunning}); err != nil {
		t.Fatal(err)
	}
	f.step()
	f.step()
	if _, err := f.db.UpdateSessionStatus(f.ctx, store.UpdateSessionStatusParams{ID: q.SessionID, Status: store.SessionStatusIdle}); err != nil {
		t.Fatal(err)
	}
	if len(f.sent) != 1 || f.sent[0] != "Final reply" || f.sids[0] != fixtureConversation {
		t.Fatalf("sent = %v to %v", f.sent, f.sids)
	}
	if _, err := f.db.UpdateSessionTitle(f.ctx, store.UpdateSessionTitleParams{ID: q.SessionID, Title: "Custom"}); err != nil {
		t.Fatal(err)
	}
	f.expectReceive(fixtureConversation, "c")
	f.expectReceive(secondConversation, "d")
	f.step()
	if len(f.queued) != 3 || f.queued[1].SessionID != q.SessionID || f.queued[2].SessionID == q.SessionID {
		t.Fatalf("child sessions were not keyed by conversation: %+v", f.queued)
	}
	if updated, err := f.db.GetSession(f.ctx, q.SessionID); err != nil || updated.Title != "Custom" {
		t.Fatalf("custom title after next SMS = %q, err = %v", updated.Title, err)
	}
	f.finish(f.queued[1], "   ", true)
	f.finish(f.queued[2], "Failed run output", false)
	f.step()
	if status := f.manage(""); len(f.sent) != 1 || status.Pending != 0 || status.Failed != 1 || status.LastSent == 0 {
		t.Fatalf("non-deliverable run outputs: sent %v, status %+v", f.sent, status)
	}
}

func TestTwilioPauseArchiveAndDisconnectGateExactDispatch(t *testing.T) {
	f := newServiceFixture(t)
	f.manage("connect")
	f.expectReceive(fixtureConversation, "a")
	f.service.SetDispatch(func(q store.QueuedMessage) error {
		f.queued = append(f.queued, q)
		return nil // The child is still busy in the core dispatcher.
	})
	f.step()
	q := f.queued[0]
	if _, err := f.db.ClaimNextQueuedMessage(f.ctx, q.SessionID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("ordinary queue claim = %v", err)
	}

	f.manage("pause")
	f.expectReceive(fixtureConversation, "b")
	f.step()
	if _, err := f.db.ClaimTwilioQueuedMessage(f.ctx, q.SessionID, q.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("claim while paused = %v", err)
	}
	if len(f.queued) != 1 || f.manage("").Pending != 1 {
		t.Fatal("pause should hold previous work and discard new inbound")
	}
	f.manage("resume")
	f.expectReceive(fixtureConversation, "b") // Retry of paused webhook stays discarded.
	if f.manage("").Pending != 1 {
		t.Fatal("message accepted during pause was queued after resume")
	}
	if _, err := f.db.ArchiveSession(f.ctx, store.ArchiveSessionParams{ID: f.parent.ID}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.db.ClaimTwilioQueuedMessage(f.ctx, q.SessionID, q.ID); !errors.Is(err, store.ErrNotFound) {
		t.Fatalf("claim after parent archive = %v", err)
	}
	if pending, err := f.db.ListQueuedMessages(f.ctx, q.SessionID); err != nil || len(pending) != 0 {
		t.Fatalf("queue after archive = %v, %v", pending, err)
	}
	if _, err := f.service.ManageChannel(f.ctx, f.parent.ID, "resume", ""); err == nil {
		t.Fatal("resumed an archived parent")
	}
	if status := f.manage("disconnect"); status.State != "disconnected" {
		t.Fatalf("disconnect = %+v", status)
	}
}

func TestTwilioConfigReplacementAndAliasOwnership(t *testing.T) {
	f := newServiceFixture(t)
	f.manage("connect")
	other := f.session()
	if _, err := f.service.ManageChannel(f.ctx, other.ID, "connect", "private"); !errors.Is(err, store.ErrInvalidArgument) {
		t.Fatalf("second active alias = %v", err)
	}
	if _, err := f.service.ManageChannel(f.ctx, other.ID, "connect", "another"); !errors.Is(err, store.ErrInvalidArgument) {
		t.Fatalf("second active conversation = %v", err)
	}
	f.expectReceive(fixtureConversation, "a")
	url := f.config.WebhookURL
	f.config.WebhookURL = "https://other.example.com/twilio/private"
	f.step()
	if code := f.receive(fixtureConversation, "b", true); code != http.StatusServiceUnavailable {
		t.Fatalf("replacement webhook status = %d", code)
	}
	if status := f.manage(""); status.State != "failed" || status.Pending != 1 || len(f.queued) != 0 {
		t.Fatalf("work must stay held after config replacement: %+v", status)
	}
	f.config.WebhookURL = url
	f.step()
	if len(f.queued) != 1 {
		t.Fatalf("work did not resume after restoring config: %+v", f.queued)
	}
	f.finish(f.queued[0], "Old reply", true)
	f.manage("disconnect")
	f.manage("connect")
	f.expectReceive(fixtureConversation, "a")
	f.expectReceive(fixtureConversation, "b")
	f.step()
	if len(f.sent) != 0 || len(f.queued) != 2 || f.queued[0].SessionID != f.queued[1].SessionID {
		t.Fatalf("reconnected work = %+v, sent = %v", f.queued, f.sent)
	}
}

func TestTwilioProviderFailuresAndInterruptedSends(t *testing.T) {
	f := newServiceFixture(t)
	f.manage("connect")
	f.service.direct = func(Config, context.Context, string) error { return errors.New("unexpected participant") }
	f.expectReceive(fixtureConversation, "a")
	f.step()
	if status := f.manage(""); status.Failed != 1 || len(f.queued) != 0 {
		t.Fatalf("unverified participants should prevent dispatch: %+v", status)
	}
	f.service.direct = func(Config, context.Context, string) error { return nil }
	for i, tc := range []struct {
		message, text string
	}{
		{"b", "Ambiguous send"},
		{"c", "Definite rejection"},
		{"d", "Interrupted after claim"},
	} {
		f.expectReceive(fixtureConversation, tc.message)
		f.step()
		f.finish(f.queued[i], tc.text, true)
		if i == 2 {
			work, err := f.db.TwilioInboundWork(f.ctx)
			if err != nil || len(work) != 1 {
				t.Fatalf("inbound before interrupted send = %+v, %v", work, err)
			}
			if err := f.service.processInbound(f.ctx, work[0]); err != nil {
				t.Fatal(err)
			}
			if _, err := f.db.ClaimTwilioReply(f.ctx, work[0].ID, f.config.Identity()); err != nil {
				t.Fatal(err)
			}
			if err := f.db.Close(); err != nil {
				t.Fatal(err)
			}
			f.open()
			if err := f.db.RecoverTwilio(f.ctx); err != nil {
				t.Fatal(err)
			}
		} else {
			f.service.send = func(_ Config, _ context.Context, _ string, text string) (string, error) {
				f.sent = append(f.sent, text)
				if i == 1 {
					return "", ErrRejected
				}
				return "", errors.New("timeout")
			}
			f.step()
		}
		f.step()
	}
	if status := f.manage(""); len(f.sent) != 2 || status.Uncertain != 2 || status.Failed != 2 || status.Pending != 0 {
		t.Fatalf("send recovery = %+v, attempts = %v", status, f.sent)
	}
}

func TestTwilioUnavailableWithoutPort(t *testing.T) {
	f := newServiceFixture(t)
	t.Setenv("THREAVE_TWILIO_PORT", "")
	f.service.available.Store(false)
	if err := f.service.Start(); err != nil {
		t.Fatal(err)
	}
	if status := f.manage(""); status.Available || status.State != "disconnected" {
		t.Fatalf("status without listener = %+v", status)
	}
	for _, action := range []string{"connect", "resume"} {
		if _, err := f.service.ManageChannel(f.ctx, f.parent.ID, action, "private"); err == nil {
			t.Fatalf("%s accepted with no listener", action)
		}
	}
}

func TestTwilioReplyLength(t *testing.T) {
	for _, text := range []string{strings.Repeat("a", 1600), strings.Repeat("😀", 800)} {
		if got := smsReply(text); got != text {
			t.Fatal("unchanged SMS at length limit was truncated")
		}
	}
	for _, text := range []string{strings.Repeat("a", 1601), strings.Repeat("😀", 801), strings.Repeat("a", 1599) + "😀"} {
		got := smsReply(text)
		if !strings.HasSuffix(got, "…") || len(utf16.Encode([]rune(got))) > 1600 {
			t.Fatalf("SMS exceeds length limit: %d UTF-16 units", len(utf16.Encode([]rune(got))))
		}
	}
}

func TestTwilioFailedDispatchRetiresInboxAndQueue(t *testing.T) {
	f := newServiceFixture(t)
	f.manage("connect")
	checks := 0
	f.service.direct = func(Config, context.Context, string) error {
		checks++
		return nil
	}
	var item store.QueuedMessage
	f.service.SetDispatch(func(q store.QueuedMessage) error {
		item = q
		if _, err := f.db.ClaimTwilioQueuedMessage(f.ctx, q.SessionID, q.ID); err != nil {
			t.Fatal(err)
		}
		if _, err := f.db.ReleaseQueuedMessage(f.ctx, store.QueueMessageIDParams{SessionID: q.SessionID, ID: q.ID}); err != nil {
			t.Fatal(err)
		}
		return errors.New("synthetic credential detail")
	})
	f.expectReceive(fixtureConversation, "a")
	f.step()
	f.step()

	if status := f.manage(""); checks != 1 || status.Failed != 1 || status.Pending != 0 ||
		status.Error != "Threave could not start the SMS-triggered run." {
		t.Fatalf("dispatch failure = %+v, checks = %d", status, checks)
	}
	if q, err := f.db.TwilioQueuedMessage(f.ctx, item.SessionID, item.ID); err != nil || q.Status != store.QueuedMessageStatusRemoved {
		t.Fatalf("queue after dispatch failure = %+v, %v", q, err)
	}
}

func TestTwilioArchiveDiscardsPendingReply(t *testing.T) {
	f := newServiceFixture(t)
	f.manage("connect")
	f.expectReceive(fixtureConversation, "a")
	f.step()
	q := f.queued[0]
	f.finish(q, "Private pending reply", true)
	work, err := f.db.TwilioInboundWork(f.ctx)
	if err != nil || len(work) != 1 {
		t.Fatalf("final inbound work = %+v, %v", work, err)
	}
	if err := f.service.processInbound(f.ctx, work[0]); err != nil {
		t.Fatal(err)
	}
	f.manage("pause")
	f.step()
	if len(f.sent) != 0 || f.manage("").Pending != 1 {
		t.Fatal("pause should hold an existing outbox item")
	}
	if _, err := f.db.ArchiveSession(f.ctx, store.ArchiveSessionParams{ID: q.SessionID}); err != nil {
		t.Fatal(err)
	}
	f.manage("resume")
	f.expectReceive(fixtureConversation, "b")
	f.step()
	if len(f.sent) != 0 || len(f.queued) != 1 || f.manage("").Pending != 0 {
		t.Fatal("archived child still has active Twilio work")
	}
}
