package httpapi

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"github.com/threave-io/threave/internal/agents/fake"
	"github.com/threave-io/threave/internal/controlcli"
	eventservice "github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/store"
)

func (*fakeHTTPStore) ListInstructionPins(context.Context, string) ([]store.InstructionPin, error) {
	return []store.InstructionPin{}, nil
}

func TestInstructionRoutes(t *testing.T) {
	ctx := context.Background()
	db, events, _, handler := newIntegrationAPI(t, ctx, fake.New())
	session := createIntegrationSession(t, ctx, db)
	other := createIntegrationSession(t, ctx, db)
	path := "/api/sessions/" + session.ID + "/instructions"
	otherPath := "/api/sessions/" + other.ID + "/instructions"
	request := func(method, url string, status int) []store.InstructionPin {
		t.Helper()
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest(method, url, nil))
		if rec.Code != status {
			t.Fatalf("%s %s: got %d, want %d: %s", method, url, rec.Code, status, rec.Body)
		}
		if status != http.StatusOK {
			return nil
		}
		var response instructionsResponse
		decodeJSON(t, rec, &response)
		if response.Instructions == nil {
			t.Fatal("missing instructions array")
		}
		return response.Instructions
	}

	msg, err := events.Append(ctx, eventservice.AppendParams{
		SessionID: session.ID, Type: "user.message.completed", Role: "user", Status: store.EventStatusCompleted,
		Payload: json.RawMessage(`{"text":"Keep changes small."}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	suffix := "/" + strconv.FormatInt(msg.Seq, 10)
	request("GET", "/api/sessions/missing/instructions", 404)
	request("PUT", path+"/0", 400)
	request("DELETE", path+"/bad", 400)
	request("PUT", otherPath+suffix, 404)
	live, cancel := events.Subscribe(session.ID)
	defer cancel()
	for _, method := range []string{"PUT", "PUT", "GET"} {
		url := path
		if method != "GET" {
			url += suffix
		}
		pins := request(method, url, 200)
		if len(pins) != 1 || pins[0].MessageSeq != msg.Seq || pins[0].Text != "Keep changes small." {
			t.Fatalf("%s: unexpected pins %#v", method, pins)
		}
	}
	if len(request("GET", otherPath, 200)) != 0 {
		t.Fatal("pin leaked to other session")
	}
	for range 2 {
		if len(request("DELETE", path+suffix, 200)) != 0 {
			t.Fatal("pin still active")
		}
	}
	history := listIntegrationEvents(t, ctx, db, session.ID)
	assertEventTypes(t, history, []string{"user.message.completed", "session.instruction_pinned", "session.instruction_unpinned"})
	for _, durable := range history[1:] {
		select {
		case got := <-live:
			if got.Seq != durable.Seq || got.Type != durable.Type {
				t.Fatalf("live event mismatch: %+v", got)
			}
		default:
			t.Fatalf("missing live event %s", durable.Type)
		}
	}
	request("PUT", path+"/"+strconv.FormatInt(history[1].Seq, 10), 400)
	if _, err := db.ArchiveSession(ctx, store.ArchiveSessionParams{ID: session.ID}); err != nil {
		t.Fatal(err)
	}
	request("PUT", path+suffix, 409)
}

func TestSessionInstructionsCLI(t *testing.T) {
	ctx := context.Background()
	db, events, _, handler := newIntegrationAPI(t, ctx, fake.New())
	server := httptest.NewServer(handler)
	defer server.Close()
	session := createIntegrationSession(t, ctx, db)
	msg, err := events.Append(ctx, eventservice.AppendParams{
		SessionID: session.ID, Type: "user.message.completed", Role: "user", Status: store.EventStatusCompleted,
		Payload: json.RawMessage(`{"text":"Use Go."}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	seq := strconv.FormatInt(msg.Seq, 10)
	var stdout bytes.Buffer
	cli := controlcli.CLI{Stdout: &stdout}
	run := func(action string, args ...string) error {
		stdout.Reset()
		return cli.Run(ctx, append([]string{"sessions", action, session.ID, "--server", server.URL}, args...))
	}
	check := func(want int, action string, args ...string) {
		t.Helper()
		if err := run(action, args...); err != nil {
			t.Fatal(err)
		}
		var result instructionsResponse
		if err := json.Unmarshal(stdout.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
		pins := result.Instructions
		if pins == nil || len(pins) != want {
			t.Fatalf("%s: %s", action, stdout.String())
		}
		if want == 1 && (pins[0].MessageSeq != msg.Seq || pins[0].PinSeq != msg.Seq+1 || pins[0].Text != "Use Go.") {
			t.Fatal(pins)
		}
	}
	check(0, "instructions")
	check(1, "pin", seq)
	check(1, "pin", seq)
	check(1, "instructions", "--json")
	if err := run("instructions", "--format", "text"); err != nil || stdout.String() != seq+"\tUse Go.\n" {
		t.Fatal(stdout.String(), err)
	}
	if err := run("pin", strconv.FormatInt(msg.Seq+1, 10)); controlcli.ExitCode(err) != controlcli.ExitTransport || !strings.Contains(err.Error(), "only saved user messages") {
		t.Fatal(err)
	}
	check(0, "unpin", seq)
	check(0, "unpin", seq)
	check(0, "instructions")
	assertEventTypes(t, listIntegrationEvents(t, ctx, db, session.ID), []string{"user.message.completed", "session.instruction_pinned", "session.instruction_unpinned"})
}
