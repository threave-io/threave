package httpapi

import (
	"encoding/json"
	"fmt"
	"strings"

	"github.com/threave-io/threave/internal/store"
)

func delegationInstructions(session store.Session) string {
	d, _ := sessionDelegation(session)
	if d != nil && d.Mode == "disabled" {
		return "Do the work yourself. Do not delegate to Threave children or native subagents."
	}
	defaults := "inherit its provider, resolved options, and workspace"
	if d != nil {
		defaults = "use this session's subagent defaults and workspace"
	}
	base := fmt.Sprintf(`You can use Threave's CLI to delegate independent work to child agents and monitor their exact runs. New runs automatically become children of this session and %s unless you override supported settings.

To delegate a named task:
  "$THREAVE_BIN" run --title "TASK NAME" --prompt-file task.md --detach --json

The result contains the child session ID and exact run ID. Then use:
  "$THREAVE_BIN" runs wait RUN_ID --timeout 10m --json
  "$THREAVE_BIN" runs report RUN_ID --json`, defaults)
	if d == nil {
		return base
	}
	var lines []string
	if d.Mode == "encouraged" {
		lines = append(lines, "Delegate independent subtasks when useful. Keep coordination, integration and verification here.")
	}
	if d.PreferThreave != nil && *d.PreferThreave {
		lines = append(lines, "Use Threave child runs in preference to the provider's built-in subagents.")
	}
	if d.MaxConcurrent != nil {
		lines = append(lines, fmt.Sprintf("Use at most %d concurrent subagents.", *d.MaxConcurrent))
	}
	if d.Agent != "" || d.Model != "" || d.Thinking != "" {
		lines = append(lines, fmt.Sprintf("Omit --agent, --model and --thinking to use the configured defaults (provider %q, model %q, thinking %q, empty fields use inherited or provider defaults).", d.Agent, d.Model, d.Thinking))
	}
	if d.Agent == "direct" {
		lines = append(lines, "Direct workers have no tools or workspace access. Include all necessary source and requirements in a self-contained prompt, request candidate code, then review the returned text, apply edits and run tests yourself.")
	}
	return strings.TrimSpace(base + "\n\n" + strings.Join(lines, "\n"))
}

// The current user message is already persisted. Send only complete earlier pairs.
func directHistory(events []store.Event) string {
	var pairs []string
	var user string
	for _, event := range events {
		if event.Type != "user.message.completed" && event.Type != "agent.message.completed" {
			continue
		}
		var msg struct {
			Text string `json:"text"`
		}
		if json.Unmarshal(event.Payload, &msg) != nil {
			user = ""
			continue
		}
		if event.Type == "user.message.completed" {
			user = msg.Text
			continue
		}
		if user != "" && msg.Text != "" {
			pairs = append(pairs, "User: "+user+"\nAssistant: "+msg.Text+"\n")
		}
		user = ""
	}
	remaining := 16 * 1024
	start := len(pairs)
	for start > 0 && len(pairs[start-1]) <= remaining {
		remaining -= len(pairs[start-1])
		start--
	}
	return strings.Join(pairs[start:], "")
}
