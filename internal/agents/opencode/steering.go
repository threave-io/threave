package opencode

import (
	"context"
	"errors"
	"fmt"

	"github.com/threave-io/threave/internal/agents"
)

type steerRequest struct {
	ctx    context.Context
	id     string
	prompt []map[string]any
	result chan error
}

// Keep the ACP reader in charge of request IDs and response routing. This
// callback is scoped to one prompt, even across successive goal turns.
func (r *acpRun) awaitPrompt(ctx context.Context, id string) (*rpcMessage, error) {
	if r.steering == nil || r.runID == "" {
		return r.awaitResponse(ctx, id)
	}
	requests := make(chan steerRequest)
	done := make(chan struct{})
	defer close(done)
	deliver := func(delivery context.Context, input agents.SteeringInput) error {
		if len(input.Skills) != 0 {
			return errors.New("opencode steering does not support skills")
		}
		prompt, err := promptContent(input.Message, input.Attachments)
		if err != nil {
			return err
		}
		request := steerRequest{ctx: delivery, prompt: prompt, result: make(chan error, 1)}
		select {
		case requests <- request:
		case <-delivery.Done():
			return delivery.Err()
		case <-done:
			return errors.New("opencode prompt ended before steering")
		}
		select {
		case err := <-request.result:
			return err
		case <-delivery.Done():
			return delivery.Err()
		case <-done:
			// Acknowledgement and turn completion can arrive back to back.
			select {
			case err := <-request.result:
				return err
			default:
				return errors.New("opencode prompt ended before steering acknowledgement")
			}
		}
	}
	unregister, err := r.steering.RegisterSteering(ctx, r.sessionID, r.runID, deliver)
	if err != nil {
		return nil, err
	}
	defer unregister()
	r.steers = requests
	defer func() { r.steers = nil }()
	return r.awaitResponse(ctx, id)
}

func steeringResult(response *rpcMessage) error {
	if response.Error != nil {
		return fmt.Errorf("opencode steering failed: %s", response.Error.Message)
	}
	if outcome := stringAt(response.Result, "outcome"); outcome != "injected" {
		return fmt.Errorf("opencode did not confirm steering (outcome %q)", outcome)
	}
	return nil
}
