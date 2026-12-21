package controlcli

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestSessionGoal(t *testing.T) {
	const endpoint = "/api/sessions/sess_test/goal"
	const missing = `{"goal":null}`
	const saved = `{"goal":{"revision":9007199254740993,"objective":"Ship it","status":"saved"}}`
	const active = `{"goal":{"revision":9007199254740994,"objective":"Ship it","status":"active"}}`
	const paused = `{"goal":{"revision":9007199254740995,"objective":"Ship it","status":"paused"}}`
	for _, tt := range []struct {
		name, method, suffix, body, current, result string
		objective                                   []string
	}{
		{name: "show", current: saved, result: saved},
		{name: "show missing", current: missing, result: missing},
		{name: "set", method: "PUT", body: `{"objective":"Ship it","revision":0}`, current: missing, result: saved, objective: []string{"Ship it"}},
		{name: "set existing", method: "PUT", body: `{"objective":"--json","revision":9007199254740993}`, current: saved, result: `{"goal":{"revision":9007199254740994,"objective":"--json","status":"saved"}}`, objective: []string{"--", "--json"}},
		{name: "start", method: "POST", suffix: "/start", body: `{"revision":9007199254740993}`, current: saved, result: active},
		{name: "pause", method: "POST", suffix: "/pause", body: `{"revision":9007199254740994}`, current: active, result: paused},
		{name: "resume", method: "POST", suffix: "/resume", body: `{"revision":9007199254740995}`, current: paused, result: `{"goal":{"revision":9007199254740996,"objective":"Ship it","status":"active"}}`},
		{name: "clear", method: "DELETE", suffix: "?revision=9007199254740995", current: paused, result: missing},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var calls atomic.Int32
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				switch calls.Add(1) {
				case 1:
					if r.Method != "GET" || r.URL.RequestURI() != endpoint {
						t.Errorf("first request got %s %s, want GET %s", r.Method, r.URL, endpoint)
					}
					fmt.Fprint(w, tt.current)
				case 2:
					body, err := io.ReadAll(r.Body)
					if r.Method != tt.method || r.URL.RequestURI() != endpoint+tt.suffix || err != nil || string(body) != tt.body {
						t.Errorf("mutation got %s %s %s (%v), want %s %s %s", r.Method, r.URL, body, err, tt.method, endpoint+tt.suffix, tt.body)
					}
					fmt.Fprint(w, tt.result)
				default:
					t.Errorf("unexpected request %s %s", r.Method, r.URL)
					http.Error(w, "unexpected request", http.StatusBadRequest)
				}
			}))
			defer server.Close()

			var stdout bytes.Buffer
			cli := CLI{Stdout: &stdout}
			action, _, _ := strings.Cut(tt.name, " ")
			args := append([]string{"sessions", "--server", server.URL, "goal", action, "sess_test"}, tt.objective...)
			if err := cli.Run(context.Background(), args); err != nil {
				t.Fatal(err)
			}
			wantCalls := int32(1)
			if tt.method != "" {
				wantCalls++
			}
			if calls.Load() != wantCalls {
				t.Errorf("got %d requests, want %d", calls.Load(), wantCalls)
			}
			var compact bytes.Buffer
			if err := json.Compact(&compact, stdout.Bytes()); err != nil || compact.String() != tt.result {
				t.Errorf("output got %s (%v), want %s", stdout.String(), err, tt.result)
			}
		})
	}
}

func TestSessionGoalConflict(t *testing.T) {
	var calls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if calls.Add(1) == 1 {
			fmt.Fprint(w, `{"goal":{"revision":7}}`)
			return
		}
		http.Error(w, `{"error":"goal revision conflict"}`, http.StatusConflict)
	}))
	defer server.Close()

	cli := CLI{Stdout: &bytes.Buffer{}}
	err := cli.Run(context.Background(), []string{"sessions", "goal", "pause", "sess_test", "--server", server.URL})
	if ExitCode(err) != ExitTransport || !strings.Contains(err.Error(), "goal revision conflict") || calls.Load() != 2 {
		t.Fatalf("got %v after %d requests", err, calls.Load())
	}
}

func TestSessionGoalUsage(t *testing.T) {
	cli := CLI{Stdout: &bytes.Buffer{}}
	for _, args := range [][]string{
		{"goal"}, {"goal", "show"}, {"goal", "show", ""}, {"goal", "show", "s", "extra"},
		{"goal", "set", "s"}, {"goal", "set", "s", " "}, {"goal", "set", "s", "one", "two"},
		{"goal", "unknown", "s"}, {"instructions", "s"}, {"pin", "s", "1"}, {"unpin", "s", "1"},
	} {
		err := cli.Run(context.Background(), append([]string{"sessions", "--server", "http://127.0.0.1:1"}, args...))
		if ExitCode(err) != ExitUsage {
			t.Errorf("%v: expected usage error, got %v", args, err)
		}
	}
}
