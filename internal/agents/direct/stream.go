package direct

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"strings"

	"github.com/threave-io/threave/internal/agents"
)

type completionChunk struct {
	Choices []struct {
		Delta struct {
			Content      string            `json:"content"`
			ToolCalls    []json.RawMessage `json:"tool_calls"`
			FunctionCall json.RawMessage   `json:"function_call"`
		} `json:"delta"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
	Error json.RawMessage `json:"error"`
}

func streamCompletion(ctx context.Context, body io.Reader, key string, emit agents.EmitFunc) error {
	const maxEventSize = 1 << 20
	scanner := bufio.NewScanner(body)
	scanner.Buffer(make([]byte, 4096), maxEventSize)

	var eventData strings.Builder
	var eventType string
	var text strings.Builder
	var redactor streamRedactor
	stopped, done := false, false

	emitDelta := func(delta string) error {
		if delta == "" {
			return nil
		}
		text.WriteString(delta)
		return emit(ctx, agents.AgentEvent{
			Type: "agent.message.delta", Role: "assistant", Status: "delta",
			Payload: map[string]any{"text": delta},
		})
	}

	handleEvent := func() error {
		if err := ctx.Err(); err != nil {
			return err
		}
		if eventType == "error" {
			return errors.New("direct: provider returned a chat completion error")
		}
		payload := strings.TrimSpace(eventData.String())
		eventData.Reset()
		eventType = ""
		if payload == "" {
			return nil
		}
		if payload == "[DONE]" {
			done = true
			return nil
		}

		var chunk completionChunk
		if err := json.Unmarshal([]byte(payload), &chunk); err != nil {
			return errors.New("direct: invalid chat completion stream event")
		}
		if hasAPIError(chunk.Error) {
			return errors.New("direct: provider returned a chat completion error")
		}
		if len(chunk.Choices) == 0 {
			return nil
		}

		choice := chunk.Choices[0]
		if choice.FinishReason == "tool_calls" || choice.FinishReason == "function_call" ||
			len(choice.Delta.ToolCalls) > 0 || hasAPIError(choice.Delta.FunctionCall) {
			return errors.New("direct: provider attempted an unsupported tool call")
		}
		if err := emitDelta(redactor.push(choice.Delta.Content, key)); err != nil {
			return err
		}
		switch choice.FinishReason {
		case "":
		case "stop":
			stopped = true
		case "length":
			return errors.New("direct: chat completion reached the provider output limit")
		case "content_filter":
			return errors.New("direct: chat completion was filtered by the provider")
		default:
			return errors.New("direct: chat completion ended with an unsupported finish reason")
		}
		return nil
	}

	for scanner.Scan() {
		line := scanner.Text()
		if line == "" {
			if err := handleEvent(); err != nil {
				return err
			}
			if done {
				break
			}
			continue
		}
		field, value, _ := strings.Cut(line, ":")
		value = strings.TrimPrefix(value, " ")
		switch field {
		case "data":
			if eventData.Len()+len(value)+1 > maxEventSize {
				return errors.New("direct: chat completion stream event exceeds size limit")
			}
			eventData.WriteString(value)
			eventData.WriteByte('\n')
		case "event":
			eventType = value
		}
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if scanner.Err() != nil {
		return errors.New("direct: failed to read chat completion stream")
	}
	if eventData.Len() > 0 || eventType != "" {
		if err := handleEvent(); err != nil {
			return err
		}
	}
	if !done && !stopped {
		return errors.New("direct: chat completion stream ended before completion")
	}
	if err := emitDelta(redactor.pending); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	if strings.TrimSpace(text.String()) == "" {
		return errors.New("direct: provider returned no completion text")
	}
	return emit(ctx, agents.AgentEvent{
		Type: "agent.message.completed", Role: "assistant", Status: "completed",
		Payload: map[string]any{"text": text.String()},
	})
}

// streamRedactor holds any trailing partial match so a key split across
// consecutive provider chunks cannot appear in the persisted message.
type streamRedactor struct {
	pending string
}

func (r *streamRedactor) push(delta, key string) string {
	if key == "" {
		return delta
	}
	delta = r.pending + delta
	var safe strings.Builder
	for {
		before, after, found := strings.Cut(delta, key)
		if !found {
			break
		}
		safe.WriteString(before)
		safe.WriteString("[redacted]")
		delta = after
	}

	keep := min(len(delta), len(key)-1)
	for keep > 0 && !strings.HasSuffix(delta, key[:keep]) {
		keep--
	}
	split := len(delta) - keep
	r.pending = delta[split:]
	safe.WriteString(delta[:split])
	return safe.String()
}
