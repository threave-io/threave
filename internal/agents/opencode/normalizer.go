package opencode

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/threave-io/threave/internal/agents"
)

type terminalKind int

const (
	terminalNone terminalKind = iota
	terminalCompleted
	terminalFailed
	terminalCancelled
)

type normalizedEvent struct {
	Event    agents.AgentEvent
	Terminal terminalKind
}

type normalizer struct {
	sessionID     string
	terminal      bool
	terminalKind  terminalKind
	terminalError string
	messageText   map[string]string
	messageOrder  []string
	thinkingText  map[string]string
	thinkingOrder []string
	planPayload   map[string]any
}

func newNormalizer() *normalizer {
	return &normalizer{
		messageText:  make(map[string]string),
		thinkingText: make(map[string]string),
	}
}

func (n *normalizer) normalize(method string, params json.RawMessage) []normalizedEvent {
	if n.terminal {
		return nil
	}
	if method != "session/update" {
		return []normalizedEvent{unknown("provider.opencode.event", method, params)}
	}

	update := mapAt(params, "update")
	updateType := stringFromMap(update, "sessionUpdate")
	if updateType == "" {
		return []normalizedEvent{unknown("provider.opencode.event", method, params)}
	}

	payload := basePayload(updateType, params)
	payload["raw_update"] = rawOrNil(mustMarshal(update))

	// ACP clients without the compaction capability receive OpenCode metadata.
	var status string
	switch updateType {
	case "compaction_update":
		status = stringFromMap(update, "status")
	case "session_info_update":
		status = stringFromMap(mapAt(params, "update", "_meta", "opencode/compaction"), "status")
	}
	switch status {
	case "started", "in_progress":
		return []normalizedEvent{{Event: agents.CompactionEvent("started", payload)}}
	case "completed", "failed", "cancelled":
		return []normalizedEvent{{Event: agents.CompactionEvent(status, payload)}}
	}

	switch updateType {
	case "agent_message_chunk":
		text := contentText(update["content"])
		payload["text"] = text
		copyMessageID(payload, update)
		n.appendMessageText(payload, text)
		return []normalizedEvent{{Event: event("agent.message.delta", "assistant", "delta", payload)}}
	case "agent_thought_chunk", "thought_message_chunk":
		text := contentText(update["content"])
		payload["text"] = text
		copyMessageID(payload, update)
		n.appendThinkingText(payload, text)
		return []normalizedEvent{{Event: event("agent.thinking.delta", "assistant", "delta", payload)}}
	case "user_message_chunk":
		payload["text"] = contentText(update["content"])
		copyMessageID(payload, update)
		return []normalizedEvent{{Event: event("provider.opencode.event", "system", "completed", payload)}}
	case "plan":
		payload["entries"] = update["entries"]
		payload["text"] = planText(update["entries"])
		n.planPayload = cloneMap(payload)
		return []normalizedEvent{{Event: event("agent.plan.delta", "assistant", "delta", payload)}}
	case "tool_call":
		copyToolFields(payload, update)
		return []normalizedEvent{{Event: event("tool.call.started", "assistant", "started", payload)}}
	case "tool_call_update":
		copyToolFields(payload, update)
		copyToolContent(payload, update["content"])
		if paths := toolContentPaths(update["content"]); len(paths) > 0 {
			payload["paths"] = paths
		}
		completed := event("tool.call.completed", "assistant", toolStatus(update), payload)
		if n.sessionID != "" && payload["provider_session_id"] == n.sessionID {
			completed.WorkspacePath = confirmedWorkspaceMove(n.sessionID, update, payload)
		}
		return []normalizedEvent{{Event: completed}}
	case "usage_update", "available_commands_update", "current_mode_update", "config_option_update", "session_info_update":
		return []normalizedEvent{{Event: event("provider.opencode.event", "system", "completed", payload)}}
	default:
		return []normalizedEvent{unknown("provider.opencode.event", updateType, params)}
	}
}

func (n *normalizer) completed(stopReason string, result json.RawMessage) []normalizedEvent {
	payload := map[string]any{
		"provider":            "opencode",
		"provider_event_type": "session/prompt",
		"stop_reason":         stopReason,
	}
	if len(result) > 0 {
		payload["raw_result"] = rawOrNil(result)
	}
	switch stopReason {
	case "cancelled":
		n.markTerminal(terminalCancelled, "opencode run cancelled")
		return []normalizedEvent{{Event: event("agent.run.cancelled", "assistant", "cancelled", payload), Terminal: terminalCancelled}}
	default:
		n.markTerminal(terminalCompleted, "")
		events := n.completedSnapshots()
		events = append(events, normalizedEvent{Event: event("agent.run.completed", "assistant", "completed", payload), Terminal: terminalCompleted})
		return events
	}
}

func (n *normalizer) appendMessageText(payload map[string]any, text string) {
	if text == "" {
		return
	}
	key := payloadTextKey(payload, "message")
	if _, ok := n.messageText[key]; !ok {
		n.messageOrder = append(n.messageOrder, key)
	}
	n.messageText[key] += text
}

func (n *normalizer) appendThinkingText(payload map[string]any, text string) {
	if text == "" {
		return
	}
	key := payloadTextKey(payload, "thinking")
	if _, ok := n.thinkingText[key]; !ok {
		n.thinkingOrder = append(n.thinkingOrder, key)
	}
	n.thinkingText[key] += text
}

func (n *normalizer) completedSnapshots() []normalizedEvent {
	events := make([]normalizedEvent, 0, len(n.thinkingOrder)+len(n.messageOrder)+1)
	for _, key := range n.thinkingOrder {
		text := n.thinkingText[key]
		if text == "" {
			continue
		}
		payload := map[string]any{
			"provider":            "opencode",
			"provider_event_type": "thinking/completed",
			"text":                text,
			"item_id":             key,
		}
		if strings.HasPrefix(key, "message:") {
			payload["message_id"] = strings.TrimPrefix(key, "message:")
		}
		events = append(events, normalizedEvent{Event: event("agent.thinking.completed", "assistant", "completed", payload)})
	}
	if n.planPayload != nil {
		payload := cloneMap(n.planPayload)
		payload["provider_event_type"] = "plan/completed"
		events = append(events, normalizedEvent{Event: event("agent.plan.completed", "assistant", "completed", payload)})
	}
	for _, key := range n.messageOrder {
		text := n.messageText[key]
		if text == "" {
			continue
		}
		payload := map[string]any{
			"provider":            "opencode",
			"provider_event_type": "agent_message/completed",
			"text":                text,
			"item_id":             key,
		}
		if strings.HasPrefix(key, "message:") {
			payload["message_id"] = strings.TrimPrefix(key, "message:")
		}
		events = append(events, normalizedEvent{Event: event("agent.message.completed", "assistant", "completed", payload)})
	}
	return events
}

func payloadTextKey(payload map[string]any, fallback string) string {
	if messageID, ok := payload["message_id"].(string); ok && messageID != "" {
		return "message:" + messageID
	}
	return fallback
}

func cloneMap(values map[string]any) map[string]any {
	next := make(map[string]any, len(values))
	for key, value := range values {
		next[key] = value
	}
	return next
}

func (n *normalizer) failed(message string, raw json.RawMessage) normalizedEvent {
	payload := map[string]any{
		"provider":            "opencode",
		"provider_event_type": "session/prompt",
		"error":               message,
	}
	if len(raw) > 0 {
		payload["raw"] = rawOrNil(raw)
	}
	n.markTerminal(terminalFailed, message)
	return normalizedEvent{Event: event("agent.run.failed", "assistant", "failed", payload), Terminal: terminalFailed}
}

func (n *normalizer) markTerminal(kind terminalKind, message string) {
	if n.terminal {
		return
	}
	n.terminal = true
	n.terminalKind = kind
	n.terminalError = message
}

func event(eventType string, role string, status string, payload map[string]any) agents.AgentEvent {
	return agents.AgentEvent{
		Type:    eventType,
		Role:    role,
		Status:  status,
		Payload: payload,
	}
}

func unknown(eventType string, providerEventType string, raw json.RawMessage) normalizedEvent {
	return normalizedEvent{Event: event(eventType, "system", "completed", map[string]any{
		"provider":            "opencode",
		"provider_event_type": providerEventType,
		"raw":                 rawOrNil(raw),
	})}
}

func basePayload(updateType string, params json.RawMessage) map[string]any {
	payload := map[string]any{
		"provider":            "opencode",
		"provider_event_type": updateType,
	}
	if sessionID := stringAt(params, "sessionId"); sessionID != "" {
		payload["provider_session_id"] = sessionID
	}
	return payload
}

func copyMessageID(payload map[string]any, update map[string]any) {
	if messageID := stringFromMap(update, "messageId"); messageID != "" {
		payload["message_id"] = messageID
	}
}

func copyToolFields(payload map[string]any, update map[string]any) {
	for _, pair := range []struct {
		payloadKey string
		updateKey  string
	}{
		{"tool_call_id", "toolCallId"},
		{"title", "title"},
		{"kind", "kind"},
		{"tool_status", "status"},
	} {
		if value := stringFromMap(update, pair.updateKey); value != "" {
			payload[pair.payloadKey] = value
		}
	}
	if rawInput := update["rawInput"]; rawInput != nil {
		payload["raw_input"] = rawInput
	}
	if rawOutput := update["rawOutput"]; rawOutput != nil {
		payload["raw_output"] = rawOutput
	}
	if locations := update["locations"]; locations != nil {
		payload["locations"] = locations
	}
}

// OpenCode wraps session_move in execute. Require both the structured tool
// receipt and the returned session identity, never the script or text alone.
func confirmedWorkspaceMove(sessionID string, update, payload map[string]any) string {
	if update["status"] != "completed" {
		return ""
	}
	output, _ := update["rawOutput"].(map[string]any)
	metadata, _ := output["metadata"].(map[string]any)
	calls, _ := metadata["toolCalls"].([]any)
	for _, item := range calls {
		call, _ := item.(map[string]any)
		if call["tool"] != "opencode.session_move" || call["status"] != "completed" {
			continue
		}
		input, _ := call["input"].(map[string]any)
		var result struct {
			SessionID string `json:"sessionID"`
			Directory string `json:"directory"`
		}
		if json.Unmarshal([]byte(stringFromMap(payload, "text")), &result) == nil &&
			result.SessionID == sessionID && filepath.IsAbs(result.Directory) && input["directory"] == result.Directory {
			return result.Directory
		}
	}
	return ""
}

func copyToolContent(payload map[string]any, raw any) {
	content, ok := raw.([]any)
	if !ok || len(content) == 0 {
		return
	}
	payload["content"] = content
	var text strings.Builder
	for _, item := range content {
		itemMap, ok := item.(map[string]any)
		if !ok {
			continue
		}
		switch stringFromMap(itemMap, "type") {
		case "content":
			if chunk := contentText(itemMap["content"]); chunk != "" {
				if text.Len() > 0 {
					text.WriteByte('\n')
				}
				text.WriteString(chunk)
			}
		case "diff":
			if path := stringFromMap(itemMap, "path"); path != "" {
				if text.Len() > 0 {
					text.WriteByte('\n')
				}
				text.WriteString(path)
			}
		}
	}
	if text.Len() > 0 {
		payload["text"] = text.String()
	}
}

func toolContentPaths(raw any) []string {
	content, ok := raw.([]any)
	if !ok {
		return nil
	}
	seen := make(map[string]bool)
	var paths []string
	for _, item := range content {
		itemMap, ok := item.(map[string]any)
		if !ok || stringFromMap(itemMap, "type") != "diff" {
			continue
		}
		path := stringFromMap(itemMap, "path")
		if path != "" && !seen[path] {
			seen[path] = true
			paths = append(paths, path)
		}
	}
	return paths
}

func toolStatus(update map[string]any) string {
	switch stringFromMap(update, "status") {
	case "failed":
		return "failed"
	case "cancelled":
		return "cancelled"
	default:
		return "completed"
	}
}

func contentText(raw any) string {
	content, ok := raw.(map[string]any)
	if !ok || stringFromMap(content, "type") != "text" {
		return ""
	}
	value, _ := content["text"].(string)
	return value
}

func planText(raw any) string {
	entries, ok := raw.([]any)
	if !ok {
		return ""
	}
	lines := make([]string, 0, len(entries))
	for _, item := range entries {
		entry, ok := item.(map[string]any)
		if !ok {
			continue
		}
		content := stringFromMap(entry, "content")
		status := stringFromMap(entry, "status")
		if content == "" {
			continue
		}
		if status != "" {
			content = fmt.Sprintf("%s: %s", status, content)
		}
		lines = append(lines, content)
	}
	return strings.Join(lines, "\n")
}

func mapAt(raw json.RawMessage, path ...string) map[string]any {
	var current any
	if err := json.Unmarshal(raw, &current); err != nil {
		return nil
	}
	for _, key := range path {
		object, ok := current.(map[string]any)
		if !ok {
			return nil
		}
		current = object[key]
	}
	object, _ := current.(map[string]any)
	return object
}

func stringAt(raw json.RawMessage, path ...string) string {
	var current any
	if err := json.Unmarshal(raw, &current); err != nil {
		return ""
	}
	for _, key := range path {
		object, ok := current.(map[string]any)
		if !ok {
			return ""
		}
		current = object[key]
	}
	value, _ := current.(string)
	return strings.TrimSpace(value)
}

func stringFromMap(values map[string]any, key string) string {
	value, _ := values[key].(string)
	return strings.TrimSpace(value)
}

func rawOrNil(raw json.RawMessage) any {
	if len(raw) == 0 {
		return nil
	}
	return json.RawMessage(raw)
}

func mustMarshal(value any) json.RawMessage {
	raw, err := json.Marshal(value)
	if err != nil {
		return nil
	}
	return raw
}
