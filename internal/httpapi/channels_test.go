package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/agents/fake"
	"github.com/threave-io/threave/internal/channels"
	"github.com/threave-io/threave/internal/store"
	"github.com/threave-io/threave/internal/telegram"
)

type testSMSChannel struct {
	dispatch func(store.QueuedMessage) error
}

func (*testSMSChannel) Kind() string { return "twilio" }
func (*testSMSChannel) Start() error { return nil }
func (a *testSMSChannel) SetDispatch(dispatch func(store.QueuedMessage) error) {
	a.dispatch = dispatch
}

func (*testSMSChannel) ManageChannel(_ context.Context, sessionID, action, name string) (any, error) {
	return map[string]string{"state": "disconnected", "session": sessionID, "action": action, "name": name}, nil
}

type testSMSAgent struct {
	*fake.Agent
	unavailable bool
}

func (a *testSMSAgent) Available() error {
	if a.unavailable {
		return errors.New("fixture agent unavailable")
	}
	return nil
}

func TestChannelSettingsRoutes(t *testing.T) {
	ctx := context.Background()
	agent := newBlockingAgent()
	db, events, runs, _ := newIntegrationAPI(t, ctx, agent)
	sess := createIntegrationSession(t, ctx, db)
	registry, err := channels.NewRegistry(&testSMSChannel{}, telegram.New(ctx, db, events, runs))
	if err != nil {
		t.Fatal(err)
	}
	agentRegistry, err := agents.NewRegistry(agent)
	if err != nil {
		t.Fatal(err)
	}
	router := NewRouter(Dependencies{Store: db, Events: events, Runs: runs, Agents: agentRegistry, Channels: registry})
	base := "/api/sessions/" + sess.ID
	for _, tc := range []struct {
		method, path, media, header, body string
		code                              int
		contains                          string
	}{
		{"GET", base + "/channels", "", "", "", 200, `"providers":["telegram","twilio"]`},
		{"GET", base + "/channels/telegram", "", "", "", 200, `"state":"disconnected"`},
		{"GET", base + "/telegram", "", "", "", 200, `"state":"disconnected"`},
		{"GET", base + "/channels/twilio", "", "", "", 200, `"action":""`},
		{"GET", base + "/channels/unknown", "", "", "", 404, "channel provider not found"},
		{"GET", "/api/sessions/missing/channels/twilio", "", "", "", 404, "session not found"},
		{"POST", base + "/channels/twilio", "application/json", "", `{"action":"connect","name":"test"}`, 403, "Open session settings"},
		{"POST", base + "/channels/twilio", "text/plain", "settings", `{"action":"connect","name":"test"}`, 415, "Expected application/json"},
		{"POST", base + "/channels/twilio", "application/json", "settings", `{}`, 400, "Channel action is required"},
		{"POST", base + "/channels/twilio", "application/json; charset=utf-8", "settings", `{"action":"connect","name":"test"}`, 200, `"action":"connect","name":"test","session":"` + sess.ID + `"`},
		{"POST", base + "/channels/twilio/send", "application/json", "settings", `{}`, 404, "not found"},
		{"POST", "/twilio/test", "application/x-www-form-urlencoded", "", "", 404, "not found"},
	} {
		t.Run(tc.method+" "+tc.path+" "+tc.contains, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path, strings.NewReader(tc.body))
			req.Header.Set("Content-Type", tc.media)
			req.Header.Set("X-Threave-Channel", tc.header)
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)
			if rec.Code != tc.code || !strings.Contains(rec.Body.String(), tc.contains) {
				t.Fatalf("got %d %s", rec.Code, rec.Body.String())
			}
			if tc.code == 200 && rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatal("status response permits caching")
			}
		})
	}
}

func TestTwilioDispatchRunsExactTurnsAndSelectsFinalReplies(t *testing.T) {
	ctx := context.Background()
	agent := &testSMSAgent{Agent: fake.New()}
	db, events, runs, _ := newIntegrationAPI(t, ctx, agent)
	parent := createIntegrationSession(t, ctx, db)
	sms := &testSMSChannel{}
	registry, err := channels.NewRegistry(sms, telegram.New(ctx, db, events, runs))
	if err != nil {
		t.Fatal(err)
	}
	agentRegistry, err := agents.NewRegistry(agent)
	if err != nil {
		t.Fatal(err)
	}
	NewRouter(Dependencies{Store: db, Events: events, Runs: runs, Agents: agentRegistry, Channels: registry})
	dispatch := func(q store.QueuedMessage) {
		t.Helper()
		if err := sms.dispatch(q); err != nil {
			t.Fatal(err)
		}
	}
	const maxDepth, alias, identity = 6, "fixture", "fixture-identity"
	const firstConversation, secondConversation = "conversation-one", "conversation-two"
	if err := db.ConnectTwilio(ctx, parent.ID, alias, identity, []string{firstConversation, secondConversation}, maxDepth); err != nil {
		t.Fatal(err)
	}
	binding, err := db.TwilioBindingByName(ctx, alias)
	if err != nil {
		t.Fatal(err)
	}
	type inboundSMS struct{ conversation, sid, body string }
	messages := []inboundSMS{
		{firstConversation, "message-one", "one"},
		{secondConversation, "message-two", "/clear"},
		{firstConversation, "message-three", "three"},
	}
	saveInbound := func(message inboundSMS) {
		t.Helper()
		if err := db.SaveTwilioInbound(ctx, binding.ID, identity, message.conversation, message.sid, message.body, "", ""); err != nil {
			t.Fatal(err)
		}
	}
	saveInbound(messages[0]) // Simulate Twilio redelivering this webhook.
	for _, message := range messages {
		saveInbound(message)
	}

	childIDs := map[string]string{}
	queuedByID := map[string]store.QueuedMessage{}
	const finalReply = "Fake agent completed the task."
	for _, message := range messages {
		pending, err := db.TwilioInboundWork(ctx)
		if err != nil || len(pending) == 0 || pending[0].ConversationSID != message.conversation {
			t.Fatalf("expected inbox head for %s, got %v (%v)", message.conversation, pending, err)
		}
		item := pending[0]
		q, err := db.QueueTwilioInbound(ctx, item.ID, identity, "+12025550142", "", maxDepth)
		if err != nil {
			t.Fatal(err)
		}
		if q.Content != message.body || q.SourceID != item.ID {
			t.Fatalf("unexpected queued prompt %q (%s)", q.Content, q.SourceID)
		}
		if _, err := db.ClaimNextQueuedMessage(ctx, q.SessionID); !errors.Is(err, store.ErrNotFound) {
			t.Fatalf("generic claim could see the SMS queue entry: %v", err)
		}
		if message == messages[0] {
			assertGuardedTwilioClaim(t, ctx, db, q, binding.ID, maxDepth, dispatch)
			agent.unavailable = true
			dispatchErr := sms.dispatch(q)
			agent.unavailable = false
			if dispatchErr == nil {
				t.Fatal("claimed prompt failed to start without reporting an error")
			}
		}
		if previous := childIDs[item.ConversationSID]; previous != "" && previous != q.SessionID {
			t.Fatal("existing conversation changed child sessions")
		}
		childIDs[item.ConversationSID] = q.SessionID
		queuedByID[q.ID] = q
		dispatch(q)
		waitFor(t, func() bool { return !runs.Active(q.SessionID) })
		dispatch(q) // A repeat kick must not create another turn or queue event.
		item.ChildID = q.SessionID
		result, err := db.TwilioFinalReply(ctx, item)
		completed, reply := result.OK, result.Text
		if err != nil || !completed || reply != finalReply {
			t.Fatalf("unexpected final reply for %q: %v %q (%v)", q.Content, completed, reply, err)
		}
		if err := db.FinishTwilioInbound(ctx, item.ID, "done", reply, ""); err != nil {
			t.Fatal(err)
		}
	}

	children, err := db.ListSessionChildren(ctx, parent.ID, false, false)
	if err != nil || len(children) != 2 || childIDs[firstConversation] == childIDs[secondConversation] {
		t.Fatalf("expected two distinct children, got %v (%v)", childIDs, err)
	}
	for conversation, want := range map[string][]string{firstConversation: {"one", "three"}, secondConversation: {"/clear"}} {
		var turns []string
		for _, e := range listIntegrationEvents(t, ctx, db, childIDs[conversation]) {
			switch e.Type {
			case "session.action.completed", "user.message.queued":
				t.Fatalf("unexpected event %s", e.Type)
			case "user.message.completed":
				payload := decodeEventPayload(t, e)
				queueID, _ := payload["queue_item_id"].(string)
				runID, _ := payload["run_id"].(string)
				q, ok := queuedByID[queueID]
				if !ok || payload["twilio_inbound"] != q.SourceID || payload["run_trigger"] != "twilio" || runID == "" || payload["telegram_web_binding"] != nil {
					t.Fatalf("unexpected inbound event %v", payload)
				}
				assertPayloadText(t, e, q.Content)
				turns = append(turns, q.Content)
			}
		}
		if !slices.Equal(turns, want) {
			t.Fatalf("turns for %s = %v, want %v", conversation, turns, want)
		}
	}
	if pending, err := db.TwilioInboundWork(ctx); err != nil || len(pending) != 0 {
		t.Fatalf("unexpected remaining inbound work: %v (%v)", pending, err)
	}
	outbox, err := db.TwilioOutboundWork(ctx)
	if err != nil || len(outbox) != len(messages) {
		t.Fatalf("expected exactly one reply per distinct inbound message, got %v (%v)", outbox, err)
	}
	for i, item := range outbox {
		if item.ConversationSID != messages[i].conversation {
			t.Fatalf("reply %d targets %s, want %s", i, item.ConversationSID, messages[i].conversation)
		}
	}
}

func assertGuardedTwilioClaim(t *testing.T, ctx context.Context, db *store.Store, q store.QueuedMessage, bindingID string, maxDepth int, dispatch func(store.QueuedMessage)) {
	t.Helper()
	if err := db.CreateTelegramBinding(ctx, store.TelegramBinding{SessionID: q.SessionID, ID: "telegram-binding", BotID: 123, Config: json.RawMessage(`{"state":"connected"}`)}); err != nil {
		t.Fatal(err)
	}
	if err := db.SetTelegramMirroring(ctx, "telegram-binding", "conversation"); err != nil {
		t.Fatal(err)
	}
	assertPending := func() {
		t.Helper()
		claimed, err := db.TwilioQueuedMessage(ctx, q.SessionID, q.ID)
		if err != nil || claimed.Status != store.QueuedMessageStatusPending {
			t.Fatalf("guarded SMS queue item status = %q (%v)", claimed.Status, err)
		}
	}
	if err := db.SetTwilioBindingState(ctx, bindingID, "paused", maxDepth); err != nil {
		t.Fatal(err)
	}
	dispatch(q)
	assertPending()
	if err := db.SetTwilioBindingState(ctx, bindingID, "connected", maxDepth); err != nil {
		t.Fatal(err)
	}
	wrong := q
	wrong.ID = "wrong-id"
	dispatch(wrong)
	assertPending()
}

func TestSMSAttachmentTargetsOnlyActiveSMSRun(t *testing.T) {
	ctx := context.Background()
	agent := newBlockingAgent()
	db, events, runs, _ := newIntegrationAPI(t, ctx, agent)
	defer agent.release()
	parent := createIntegrationSession(t, ctx, db)
	sms := &testSMSChannel{}
	registry, err := channels.NewRegistry(sms)
	if err != nil {
		t.Fatal(err)
	}
	agentsRegistry, err := agents.NewRegistry(agent)
	if err != nil {
		t.Fatal(err)
	}
	router := NewRouter(Dependencies{Store: db, Events: events, Runs: runs, Agents: agentsRegistry, Channels: registry})
	if err := db.ConnectTwilio(ctx, parent.ID, "demo", "identity", []string{"chat"}, 6); err != nil {
		t.Fatal(err)
	}
	binding, err := db.TwilioBindingByName(ctx, "demo")
	if err != nil {
		t.Fatal(err)
	}
	if err := db.SaveTwilioInbound(ctx, binding.ID, "identity", "chat", "msg", "send me a chart", "", ""); err != nil {
		t.Fatal(err)
	}
	work, err := db.TwilioInboundWork(ctx)
	if err != nil || len(work) != 1 {
		t.Fatal(err)
	}
	q, err := db.QueueTwilioInbound(ctx, work[0].ID, "identity", "chat", "", 6)
	if err != nil {
		t.Fatal(err)
	}
	if err := sms.dispatch(q); err != nil {
		t.Fatal(err)
	}
	input := nextCommandTestInput(t, agent)
	const photo = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII="
	attach := func(sessionID, runID, data string, want int) {
		t.Helper()
		body, _ := json.Marshal(map[string]string{"run_id": runID, "image": data})
		req := httptest.NewRequest("POST", "/api/sessions/"+sessionID+"/channels/twilio/attachment", strings.NewReader(string(body)))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != want {
			t.Fatalf("got %d want %d: %s", rec.Code, want, rec.Body.String())
		}
	}
	attach(parent.ID, input.RunID, photo, 403)
	attach(q.SessionID, input.RunID, "YWJj", 400)
	attach(q.SessionID, input.RunID, photo, 200)
	agent.release()
	waitFor(t, func() bool { return !runs.Active(q.SessionID) })
	attach(q.SessionID, input.RunID, photo, 403)
	item := work[0]
	item.ChildID = q.SessionID
	result, err := db.TwilioFinalReply(ctx, item)
	if err != nil || !result.OK || len(result.Photo) == 0 {
		t.Fatalf("missing MMS photo: %v", err)
	}
}
