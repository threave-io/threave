package direct

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/threave-io/threave/internal/agents"
)

func configure(t *testing.T, baseURL, key, model string) {
	t.Helper()
	t.Setenv("THREAVE_DIRECT_BASE_URL", baseURL)
	t.Setenv("THREAVE_DIRECT_API_KEY", key)
	t.Setenv("THREAVE_DIRECT_API_KEY_FILE", "")
	t.Setenv("THREAVE_DIRECT_MODEL", model)
}

func TestAvailability(t *testing.T) {
	configure(t, "", "", "")
	agent := New()
	if agent.Type() != "direct" {
		t.Fatalf("type = %q", agent.Type())
	}
	if err := agent.Available(); !errors.Is(err, agents.ErrUnavailable) {
		t.Fatalf("missing URL: %v", err)
	}
	for _, invalid := range []string{"https://example.test", "https://user:pass@example.test/v1", "ftp://example.test/v1", "https://example.test/v1?k=secret"} {
		t.Setenv("THREAVE_DIRECT_BASE_URL", invalid)
		if err := agent.Available(); !errors.Is(err, agents.ErrUnavailable) {
			t.Fatalf("invalid URL %q: %v", invalid, err)
		}
	}
	t.Setenv("THREAVE_DIRECT_BASE_URL", "http://localhost:18888/api/v1/")
	if err := agent.Available(); err != nil {
		t.Fatalf("valid keyless config: %v", err)
	}
	t.Setenv("THREAVE_DIRECT_API_KEY_FILE", "/missing-secret-path")
	if err := agent.Available(); !errors.Is(err, agents.ErrUnavailable) || strings.Contains(err.Error(), "missing-secret-path") {
		t.Fatalf("unreadable key file: %v", err)
	}
	t.Setenv("THREAVE_DIRECT_API_KEY", "env-key")
	if err := agent.Available(); err != nil {
		t.Fatalf("environment key should take precedence: %v", err)
	}
}

func TestOptions(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet || r.URL.Path != "/prefix/v1/models" || r.Header.Get("Authorization") != "Bearer file-key" {
			t.Errorf("unexpected model discovery request: %s %s", r.Method, r.URL.Path)
		}
		fmt.Fprint(w, `{"data":[{"id":"first"},{"id":"preferred"},{"id":"first"},{"id":""}]}`)
	}))
	defer server.Close()
	configure(t, server.URL+"/prefix/v1/", "", "preferred")
	path := filepath.Join(t.TempDir(), "key")
	if err := os.WriteFile(path, []byte("file-key\n"), 0600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("THREAVE_DIRECT_API_KEY_FILE", path)

	options, err := New().Options(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if options.DefaultModel != "preferred" || len(options.Models) != 2 ||
		options.Models[0].Model != "first" || options.Models[0].IsDefault ||
		options.Models[1].Model != "preferred" || !options.Models[1].IsDefault {
		t.Fatalf("unexpected options: %+v", options)
	}
}

func TestRunStreamsCandidateWithHistory(t *testing.T) {
	const key = "bearer-secret"
	const userPrompt = `<conversation_history>
Prior discussion
</conversation_history>

<threave_pinned_instructions>
The user pinned these instructions for this run. Follow them where relevant, with the current request taking precedence.

Prefer table tests.
</threave_pinned_instructions>

Current task`
	receivedFirstDelta := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/v1/chat/completions" ||
			r.Header.Get("Authorization") != "Bearer "+key || r.Header.Get("Accept") != "text/event-stream" ||
			r.Header.Get("Content-Type") != "application/json" {
			t.Errorf("unexpected completion request: %s %s", r.Method, r.URL.Path)
		}
		var request struct {
			completionRequest
			Tools json.RawMessage `json:"tools"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			return
		}
		if !request.Stream || request.Model != "override" || request.Tools != nil ||
			len(request.Messages) != 2 || request.Messages[0].Role != "system" ||
			request.Messages[1] != (message{Role: "user", Content: userPrompt}) {
			t.Errorf("unexpected request: %+v", request)
		}

		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, ": keepalive\r\n\r\ndata: {\"choices\":[{\"delta\":{\"content\":\"Candidate bearer-\"}}]}\r\n\r\n")
		w.(http.Flusher).Flush()
		select {
		case <-receivedFirstDelta:
		case <-r.Context().Done():
			return
		}
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"secret code\"}}]}\n\n")
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{},\n")
		fmt.Fprint(w, "data: \"finish_reason\":\"stop\"}]}\n\ndata: [DONE]\n\n")
	}))
	defer server.Close()
	configure(t, server.URL+"/v1", key, "default")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	var kinds []string
	var deltas strings.Builder
	var final string
	err := New().Run(ctx, agents.AgentInput{
		Message:            "Current task",
		Context:            "private Threave bootstrap",
		PinnedInstructions: []string{"Prefer table tests."},
		Metadata:           map[string]any{"model": "override", "direct_history": "Prior discussion"},
	}, func(_ context.Context, event agents.AgentEvent) error {
		kinds = append(kinds, event.Type)
		switch event.Type {
		case "agent.message.delta":
			if deltas.Len() == 0 {
				close(receivedFirstDelta)
			}
			deltas.WriteString(event.Payload.(map[string]any)["text"].(string))
		case "agent.message.completed":
			final = event.Payload.(map[string]any)["text"].(string)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"agent.run.started", "agent.message.delta", "agent.message.delta", "agent.message.completed", "agent.run.completed"}
	if !reflect.DeepEqual(kinds, want) || deltas.String() != "Candidate [redacted] code" || final != deltas.String() {
		t.Fatalf("events = %v, deltas = %q, completed = %q", kinds, deltas.String(), final)
	}
}

func TestRunDiscoversModelWhenUnspecified(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			t.Error("unexpected authorization for keyless endpoint")
		}
		switch r.URL.Path {
		case "/v1/models":
			fmt.Fprint(w, `{"data":[{"id":"discovered"}]}`)
		case "/v1/chat/completions":
			var request completionRequest
			if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
				t.Error(err)
			}
			if request.Model != "discovered" {
				t.Errorf("model = %q", request.Model)
			}
			fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"Candidate\"},\"finish_reason\":\"stop\"}]}\n\n")
		default:
			t.Errorf("unexpected endpoint %s", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer server.Close()
	configure(t, server.URL+"/v1", "", "")
	if err := New().Run(context.Background(), agents.AgentInput{Message: "Task"}, discard); err != nil {
		t.Fatal(err)
	}
}

func TestRunReturnsSafeProviderErrors(t *testing.T) {
	const key = "private-test-key"
	for _, tc := range []struct {
		name   string
		status int
		body   string
		want   string
	}{
		{"http error", 401, key, "HTTP 401"},
		{"redirect", 307, key, "HTTP 307"},
		{"provider error", 200, "data: {\"error\":{\"message\":\"" + key + "\"}}\n\n", "provider returned a chat completion error"},
		{"malformed", 200, "data: not json " + key + "\n\n", "invalid chat completion stream event"},
		{"truncated", 200, "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n", "ended before completion"},
		{"empty", 200, "data: [DONE]\n\n", "no completion text"},
		{"tool call", 200, "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"id\":\"call_1\"}]}}]}\n\n", "unsupported tool call"},
		{"output limit", 200, "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"},\"finish_reason\":\"length\"}]}\n\n", "provider output limit"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/v1/chat/completions" {
					t.Errorf("unexpected request to %s", r.URL.Path)
				}
				w.Header().Set("Location", "/redirected")
				w.WriteHeader(tc.status)
				fmt.Fprint(w, tc.body)
			}))
			defer server.Close()
			configure(t, server.URL+"/v1", key, "default")
			err := New().Run(context.Background(), agents.AgentInput{Message: "Task"}, func(_ context.Context, event agents.AgentEvent) error {
				if event.Type == "agent.run.completed" || event.Type == "agent.message.completed" ||
					strings.Contains(fmt.Sprint(event.Payload), key) {
					t.Errorf("unexpected event: %+v", event)
				}
				return nil
			})
			if err == nil || !strings.Contains(err.Error(), tc.want) || strings.Contains(err.Error(), key) {
				t.Fatalf("error = %v, want %q without credentials", err, tc.want)
			}
		})
	}
}

func TestRunCancellationClosesStream(t *testing.T) {
	requestClosed := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n")
		w.(http.Flusher).Flush()
		<-r.Context().Done()
		close(requestClosed)
	}))
	defer server.Close()
	configure(t, server.URL+"/v1", "", "default")
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	err := New().Run(ctx, agents.AgentInput{Message: "Task"}, func(_ context.Context, event agents.AgentEvent) error {
		switch event.Type {
		case "agent.message.delta":
			cancel()
		case "agent.run.completed", "agent.message.completed":
			t.Errorf("unexpected completed event: %+v", event)
		}
		return nil
	})
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("error = %v, want cancellation", err)
	}
	select {
	case <-requestClosed:
	case <-time.After(time.Second):
		t.Fatal("provider request remained open after cancellation")
	}
}

func discard(context.Context, agents.AgentEvent) error { return nil }
