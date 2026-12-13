package httpapi

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/store"
)

func delegationAgentType(parent store.Session, policy *store.DelegationOptions) string {
	if policy != nil && policy.Agent != "" {
		return policy.Agent
	}
	return parent.AgentType
}

func sessionDelegation(parent store.Session) (*store.DelegationOptions, error) {
	var options struct {
		Delegation *store.DelegationOptions `json:"delegation"`
	}
	if len(parent.AgentOptions) > 0 {
		if err := json.Unmarshal(parent.AgentOptions, &options); err != nil {
			return nil, fmt.Errorf("decode parent delegation: %w", err)
		}
	}
	return options.Delegation, nil
}

func delegationThinkingKey(agentType string) string {
	switch agentType {
	case "codex":
		return "reasoning_effort"
	case "claude":
		return "effort"
	case "pi":
		return "thinking_level"
	default:
		return ""
	}
}

func normalizeDelegation(requested *createAgentOptions) {
	if requested == nil || requested.Delegation == nil {
		return
	}
	policy := requested.Delegation
	policy.Agent = strings.TrimSpace(policy.Agent)
	policy.Model = strings.TrimSpace(policy.Model)
	policy.Thinking = strings.TrimSpace(policy.Thinking)
}

func (api API) validateDelegation(ctx context.Context, parentAgentType string, requested *createAgentOptions) error {
	if requested == nil || requested.Delegation == nil {
		return nil
	}
	if parentAgentType == "direct" {
		return fmt.Errorf("direct sessions cannot delegate")
	}
	normalizeDelegation(requested)
	policy := requested.Delegation
	switch policy.Mode {
	case "auto", "encouraged", "disabled":
	default:
		return fmt.Errorf("delegation.mode must be auto, encouraged, or disabled")
	}
	if policy.MaxConcurrent != nil && *policy.MaxConcurrent <= 0 {
		return fmt.Errorf("delegation.max_concurrent must be a positive integer")
	}

	target := delegationAgentType(store.Session{AgentType: parentAgentType}, policy)
	agent, ok := api.agents.Get(target)
	if !ok {
		return fmt.Errorf("unsupported delegation agent %q", target)
	}
	if policy.Thinking != "" && delegationThinkingKey(target) == "" {
		return fmt.Errorf("delegation.thinking is unsupported by agent %q", target)
	}
	if err := validateAgentRuntimeOptions(ctx, agent, policy.Model, policy.Thinking, false, false); err != nil {
		return fmt.Errorf("invalid delegation options: %w", err)
	}
	return nil
}

func (api API) resolveCreateAgentOptions(ctx context.Context, agent agents.Agent, parent store.Session, policy *store.DelegationOptions, agentType string, requested *createAgentOptions, validateRuntime bool) (json.RawMessage, error) {
	if err := api.validateDelegation(ctx, agentType, requested); err != nil {
		return nil, err
	}
	var options json.RawMessage
	var applied bool
	var err error
	if parent.ID == "" {
		options, err = createSessionAgentOptions(agentType, requested)
	} else {
		options, applied, err = childAgentOptions(parent, policy, agentType, requested)
	}
	if err != nil {
		return nil, err
	}
	if applied {
		var effective createAgentOptions
		if err := json.Unmarshal(options, &effective); err != nil {
			return nil, err
		}
		requested = &effective
	}
	if validateRuntime || applied || agentType == "direct" {
		if err := validateCreateRunOptions(ctx, agent, agentType, requested); err != nil {
			return nil, err
		}
	}
	return options, nil
}

// Child overrides take precedence over delegation defaults, which in turn take
// precedence over inherited settings for same-provider children.
func childAgentOptions(parent store.Session, policy *store.DelegationOptions, agentType string, requested *createAgentOptions) (json.RawMessage, bool, error) {
	encoded, err := createSessionAgentOptions(agentType, requested)
	if err != nil {
		return nil, false, err
	}

	options, err := agentOptionsObject(encoded)
	if err != nil {
		return nil, false, err
	}
	explicit := providerAgentOptions(options, agentType)
	if agentType == parent.AgentType {
		options, err = agentOptionsObject(parent.AgentOptions)
		if err != nil {
			return nil, false, err
		}
		delete(options, "delegation")
		// Merge raw explicit overrides so implicit create defaults do not
		// replace the parent's permission policy or runtime settings.
		if requested != nil {
			raw, err := json.Marshal(requested)
			if err != nil {
				return nil, false, err
			}
			overrides, err := agentOptionsObject(raw)
			if err != nil {
				return nil, false, err
			}
			explicit = providerAgentOptions(overrides, agentType)
			if delegation, ok := overrides["delegation"]; ok {
				options["delegation"] = delegation
			}
			provider := providerAgentOptions(options, agentType)
			for key, value := range explicit {
				provider[key] = value
			}
			if len(provider) > 0 || requested.Delegation == nil {
				options[agentType] = provider
			}
		}
	}

	applied := false
	if policy != nil && agentType == delegationAgentType(parent, policy) {
		provider := providerAgentOptions(options, agentType)
		if value, _ := explicit["model"].(string); policy.Model != "" && strings.TrimSpace(value) == "" {
			provider["model"] = policy.Model
			applied = true
		}
		if key := delegationThinkingKey(agentType); key != "" && policy.Thinking != "" {
			if value, _ := explicit[key].(string); strings.TrimSpace(value) == "" {
				provider[key] = policy.Thinking
				applied = true
			}
		}
		if applied {
			options[agentType] = provider
		}
	}
	result, err := json.Marshal(options)
	return result, applied, err
}
