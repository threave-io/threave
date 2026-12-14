package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/store"

	"github.com/threave-io/threave/internal/agents/fake"
)

func TestScheduleCRUDRunNowAndCancel(t *testing.T) {
	ctx := context.Background()
	database, _, _, handler := newIntegrationAPI(t, ctx, fake.New())
	session := createIntegrationSession(t, ctx, database)

	created := postJSON(handler, "/api/sessions/"+session.ID+"/schedules", `{"name":"Morning check","prompt":"Inspect the repository","cadence":{"kind":"daily","time":"09:00"},"timezone":"America/New_York","enabled":true}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("create schedule: status=%d body=%s", created.Code, created.Body.String())
	}
	var schedule scheduleResponse
	decodeJSON(t, created, &schedule)
	if schedule.ID == "" || schedule.NextRunAt == nil || !schedule.Enabled || schedule.TelegramDelivery != store.TelegramDeliveryExplicit {
		t.Fatalf("unexpected schedule: %#v", schedule)
	}

	listed := httptest.NewRecorder()
	handler.ServeHTTP(listed, httptest.NewRequest(http.MethodGet, "/api/sessions/"+session.ID+"/schedules", nil))
	if listed.Code != http.StatusOK || !strings.Contains(listed.Body.String(), schedule.ID) {
		t.Fatalf("list schedules: status=%d body=%s", listed.Code, listed.Body.String())
	}

	run := postJSON(handler, "/api/sessions/"+session.ID+"/schedules/"+schedule.ID+"/run-now", `{}`)
	if run.Code != http.StatusAccepted {
		t.Fatalf("run now: status=%d body=%s", run.Code, run.Body.String())
	}
	var occurrence occurrenceResponse
	decodeJSON(t, run, &occurrence)
	if occurrence.ID == "" || occurrence.Trigger != "manual" {
		t.Fatalf("unexpected occurrence: %#v", occurrence)
	}

	pausedBody := `{"name":"Morning check","prompt":"Inspect the repository","cadence":{"kind":"daily","time":"10:00"},"timezone":"America/New_York","enabled":false}`
	pausedReq := httptest.NewRequest(http.MethodPatch, "/api/sessions/"+session.ID+"/schedules/"+schedule.ID, strings.NewReader(pausedBody))
	pausedReq.Header.Set("Content-Type", "application/json")
	paused := httptest.NewRecorder()
	handler.ServeHTTP(paused, pausedReq)
	if paused.Code != http.StatusOK {
		t.Fatalf("pause schedule: status=%d body=%s", paused.Code, paused.Body.String())
	}
}

func TestScheduleRejectsInvalidCron(t *testing.T) {
	ctx := context.Background()
	database, _, _, handler := newIntegrationAPI(t, ctx, fake.New())
	session := createIntegrationSession(t, ctx, database)
	rec := postJSON(handler, "/api/sessions/"+session.ID+"/schedules", `{"prompt":"Run","cadence":{"kind":"cron","expression":"not cron"},"timezone":"UTC","enabled":true}`)
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected bad request, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestScheduleTelegramDeliveryAPI(t *testing.T) {
	ctx := context.Background()
	database, _, _, handler := newIntegrationAPI(t, ctx, fake.New())
	session := createIntegrationSession(t, ctx, database)
	path := "/api/sessions/" + session.ID + "/schedules"
	const fields = `"prompt":"Inspect","cadence":{"kind":"daily","time":"09:00"},"timezone":"UTC"`

	created := postJSON(handler, path, `{`+fields+`,"telegram_delivery":"full"}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("create schedule: %d %s", created.Code, created.Body.String())
	}
	var schedule scheduleResponse
	decodeJSON(t, created, &schedule)
	if schedule.TelegramDelivery != store.TelegramDeliveryFull {
		t.Fatalf("create delivery = %q", schedule.TelegramDelivery)
	}
	path += "/" + schedule.ID
	for _, tc := range []struct {
		suffix string
		want   string
	}{
		{"", store.TelegramDeliveryFull},
		{`,"telegram_delivery":"final"`, store.TelegramDeliveryFinal},
		{`,"telegram_delivery":"silent"`, store.TelegramDeliverySilent},
		{`,"telegram_delivery":"explicit"`, store.TelegramDeliveryExplicit},
		{`,"telegram_delivery":""`, ""},
		{`,"telegram_delivery":"conversation"`, ""},
	} {
		req := httptest.NewRequest(http.MethodPatch, path, strings.NewReader(`{`+fields+tc.suffix+`}`))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		if tc.want == "" {
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("patch %q: %d %s", tc.suffix, rec.Code, rec.Body.String())
			}
			continue
		}
		if rec.Code != http.StatusOK {
			t.Fatalf("patch %q: %d %s", tc.suffix, rec.Code, rec.Body.String())
		}
		decodeJSON(t, rec, &schedule)
		if schedule.TelegramDelivery != tc.want {
			t.Fatalf("patch %q: got %q, want %q", tc.suffix, schedule.TelegramDelivery, tc.want)
		}
	}
}

func TestScheduleRunNowKeepsQueuedTelegramDelivery(t *testing.T) {
	ctx := context.Background()
	agent := newBlockingAgent()
	database, _, runs, handler := newIntegrationAPI(t, ctx, agent)
	session := createIntegrationSession(t, ctx, database)
	t.Cleanup(func() {
		agent.release()
		waitFor(t, func() bool { return !runs.Active(session.ID) })
	})

	bind := func(id string) {
		t.Helper()
		if err := database.CreateTelegramBinding(ctx, store.TelegramBinding{
			ID: id, SessionID: session.ID, BotID: 1, Config: json.RawMessage(`{"state":"connected"}`),
		}); err != nil {
			t.Fatal(err)
		}
		if err := database.SetTelegramMirroring(ctx, id, "conversation"); err != nil {
			t.Fatal(err)
		}
	}
	nextInput := func() agents.AgentInput {
		t.Helper()
		select {
		case input := <-agent.started:
			return input
		case <-time.After(2 * time.Second):
			t.Fatal("timed out waiting for agent input")
			return agents.AgentInput{}
		}
	}

	bind("original")
	base := "/api/sessions/" + session.ID
	if rec := postJSON(handler, base+"/messages", `{"content":"Hold the queue"}`); rec.Code != http.StatusAccepted {
		t.Fatalf("start manual run: %d %s", rec.Code, rec.Body.String())
	}
	manual := nextInput()
	if mode, id, err := database.TelegramRunDelivery(ctx, session.ID, manual.RunID); err != nil || mode != "" || id != "" {
		t.Fatalf("manual delivery = (%q, %q, %v)", mode, id, err)
	}
	const fields = `"prompt":"Inspect","cadence":{"kind":"daily","time":"09:00"},"timezone":"UTC"`
	created := postJSON(handler, base+"/schedules", `{`+fields+`,"telegram_delivery":"final"}`)
	if created.Code != http.StatusCreated {
		t.Fatalf("create schedule: %d %s", created.Code, created.Body.String())
	}
	var schedule scheduleResponse
	decodeJSON(t, created, &schedule)
	path := base + "/schedules/" + schedule.ID
	run := postJSON(handler, path+"/run-now", `{}`)
	if run.Code != http.StatusAccepted {
		t.Fatalf("run now: %d %s", run.Code, run.Body.String())
	}
	var occurrence occurrenceResponse
	decodeJSON(t, run, &occurrence)
	req := httptest.NewRequest(http.MethodPatch, path, strings.NewReader(`{`+fields+`,"telegram_delivery":"silent"}`))
	req.Header.Set("Content-Type", "application/json")
	patched := httptest.NewRecorder()
	handler.ServeHTTP(patched, req)
	if patched.Code != http.StatusOK {
		t.Fatalf("patch schedule: %d %s", patched.Code, patched.Body.String())
	}
	if err := database.DeleteTelegramBinding(ctx, "original"); err != nil {
		t.Fatal(err)
	}
	bind("replacement")

	agent.release()
	input := nextInput()
	if input.Message != "Inspect" || !strings.Contains(input.Context, "automatically delivers the final reply") ||
		!strings.Contains(input.Context, "Do not send Telegram notifications separately.") {
		t.Fatalf("unexpected scheduled agent input: %s %s", input.Message, input.Context)
	}
	mode, id, err := database.TelegramRunDelivery(ctx, session.ID, input.RunID)
	if err != nil || mode != store.TelegramDeliveryFinal || id != "original" {
		t.Fatalf("scheduled delivery = (%q, %q, %v)", mode, id, err)
	}
	var scheduledPrompt map[string]any
	for _, event := range listIntegrationEvents(t, ctx, database, session.ID) {
		if event.Type != "user.message.completed" {
			continue
		}
		var payload map[string]any
		if err := json.Unmarshal(event.Payload, &payload); err != nil {
			t.Fatal(err)
		}
		if payload["occurrence_id"] == occurrence.ID {
			scheduledPrompt = payload
		}
	}
	if scheduledPrompt["run_id"] != input.RunID || scheduledPrompt["telegram_delivery"] != store.TelegramDeliveryFinal ||
		scheduledPrompt["telegram_schedule_binding"] != "original" || scheduledPrompt["telegram_web_binding"] != nil ||
		scheduledPrompt["telegram_web_mode"] != nil || scheduledPrompt["telegram_binding"] != nil {
		t.Fatalf("unexpected scheduled prompt event: %#v", scheduledPrompt)
	}
}
