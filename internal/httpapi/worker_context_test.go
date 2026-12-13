package httpapi

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/threave-io/threave/internal/store"
)

func TestSessionWorkerInstructions(t *testing.T) {
	parent := store.Session{AgentType: "codex", WorkspacePath: t.TempDir(), AgentOptions: json.RawMessage(`{"delegation":{"mode":"encouraged","prefer_threave":true,"agent":"direct","model":"qwen4","max_concurrent":3}}`)}
	got := (API{}).agentRuntimeContext(parent, "run")
	for _, want := range []string{"Delegate independent", "Use Threave child runs", "at most 3", "qwen4", "no tools", "run --title"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %q", want)
		}
	}
	parent.AgentOptions = json.RawMessage(`{"delegation":{"mode":"disabled"}}`)
	got = (API{}).agentRuntimeContext(parent, "run")
	if strings.Contains(got, "run --title") || !strings.Contains(got, "Do not delegate") || !strings.Contains(got, "search ") {
		t.Error(got)
	}
	parent.AgentType = "direct"
	if (API{}).agentRuntimeContext(parent, "run") != "" {
		t.Error("direct received tool instructions")
	}
}

func TestDirectHistoryOnlyIncludesPriorCompletedPairs(t *testing.T) {
	events := []store.Event{
		{Type: "user.message.completed", Payload: json.RawMessage(`{"text":"first"}`)},
		{Type: "agent.message.delta", Payload: json.RawMessage(`{"text":"part"}`)},
		{Type: "agent.message.completed", Payload: json.RawMessage(`{"text":"answer"}`)},
		{Type: "user.message.completed", Payload: json.RawMessage(`{"text":"now"}`)},
	}
	if got := directHistory(events); got != "User: first\nAssistant: answer\n" {
		t.Fatal(got)
	}
	events[0].Payload, _ = json.Marshal(map[string]string{"text": strings.Repeat("x", 17000)})
	if directHistory(events) != "" {
		t.Error("oversized history")
	}
}
