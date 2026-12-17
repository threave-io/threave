package direct

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/threave-io/threave/internal/agents"
)

const Type = "direct"

const instructions = "You are a text-only assistant. You can provide explanations and candidate code or patches. You have no tools or runtime access. Do not claim to have executed commands, edited files, or performed external actions."

type Agent struct {
	getenv func(string) string
	client *http.Client
}

var (
	_ agents.Agent           = (*Agent)(nil)
	_ agents.Availability    = (*Agent)(nil)
	_ agents.OptionsProvider = (*Agent)(nil)
)

func New() *Agent { return NewWithEnv(os.Getenv) }

func NewWithEnv(getenv func(string) string) *Agent {
	return &Agent{
		getenv: getenv,
		client: &http.Client{
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
	}
}

func (a *Agent) Type() string { return Type }

type config struct {
	baseURL string
	apiKey  string
	model   string
}

func (a *Agent) loadConfig() (config, error) {
	rawURL := strings.TrimRight(strings.TrimSpace(a.getenv("THREAVE_DIRECT_BASE_URL")), "/")
	if rawURL == "" {
		return config{}, fmt.Errorf("%w: THREAVE_DIRECT_BASE_URL is required", agents.ErrUnavailable)
	}
	base, err := url.Parse(rawURL)
	if err != nil || (base.Scheme != "http" && base.Scheme != "https") || base.Hostname() == "" ||
		base.User != nil || base.ForceQuery || base.RawQuery != "" || base.Fragment != "" ||
		!strings.HasSuffix(base.Path, "/v1") {
		return config{}, fmt.Errorf("%w: THREAVE_DIRECT_BASE_URL must be an HTTP(S) URL ending in /v1, without credentials, query, or fragment", agents.ErrUnavailable)
	}

	key := strings.TrimSpace(a.getenv("THREAVE_DIRECT_API_KEY"))
	if path := strings.TrimSpace(a.getenv("THREAVE_DIRECT_API_KEY_FILE")); key == "" && path != "" {
		data, err := os.ReadFile(path)
		if err != nil {
			return config{}, fmt.Errorf("%w: cannot read THREAVE_DIRECT_API_KEY_FILE", agents.ErrUnavailable)
		}
		key = strings.TrimSpace(string(data))
		if key == "" {
			return config{}, fmt.Errorf("%w: THREAVE_DIRECT_API_KEY_FILE is empty", agents.ErrUnavailable)
		}
	}
	for _, ch := range key {
		if ch <= ' ' || ch >= 0x7f {
			return config{}, fmt.Errorf("%w: direct API key contains invalid characters", agents.ErrUnavailable)
		}
	}

	return config{baseURL: base.String(), apiKey: key, model: strings.TrimSpace(a.getenv("THREAVE_DIRECT_MODEL"))}, nil
}

func (a *Agent) Available() error {
	_, err := a.loadConfig()
	return err
}

func (a *Agent) Options(ctx context.Context) (agents.Options, error) {
	if err := ctx.Err(); err != nil {
		return agents.Options{}, err
	}
	cfg, err := a.loadConfig()
	if err != nil {
		return agents.Options{}, err
	}
	return a.discoverModels(ctx, cfg)
}

func (a *Agent) discoverModels(ctx context.Context, cfg config) (agents.Options, error) {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	resp, err := a.request(ctx, cfg, http.MethodGet, "/models", "application/json", nil)
	if err != nil {
		return agents.Options{}, err
	}
	defer resp.Body.Close()

	var catalog struct {
		Data *[]struct {
			ID string `json:"id"`
		} `json:"data"`
		Error json.RawMessage `json:"error"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&catalog); err != nil {
		if err := ctx.Err(); err != nil {
			return agents.Options{}, err
		}
		return agents.Options{}, errors.New("direct: invalid models response")
	}
	if hasAPIError(catalog.Error) {
		return agents.Options{}, errors.New("direct: provider returned an error during model discovery")
	}
	if catalog.Data == nil {
		return agents.Options{}, errors.New("direct: models response is missing data")
	}

	options := agents.Options{
		DefaultModel:       cfg.model,
		Models:             []agents.ModelOption{},
		CollaborationModes: []agents.CollaborationModeOption{},
	}
	seen := make(map[string]bool)
	for _, model := range *catalog.Data {
		id := model.ID
		if strings.TrimSpace(id) == "" || seen[id] || (cfg.apiKey != "" && strings.Contains(id, cfg.apiKey)) {
			continue
		}
		seen[id] = true
		options.Models = append(options.Models, agents.ModelOption{ID: id, Model: id, DisplayName: id})
	}
	if options.DefaultModel == "" && len(options.Models) > 0 {
		options.DefaultModel = options.Models[0].Model
	}
	if options.DefaultModel != "" && !seen[options.DefaultModel] {
		id := options.DefaultModel
		if cfg.apiKey != "" && strings.Contains(id, cfg.apiKey) {
			return agents.Options{}, errors.New("direct: configured model contains the API key")
		}
		options.Models = append(options.Models, agents.ModelOption{ID: id, Model: id, DisplayName: id})
	}
	for i := range options.Models {
		options.Models[i].IsDefault = options.Models[i].Model == options.DefaultModel
	}
	return options, nil
}

type message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type completionRequest struct {
	Model    string    `json:"model"`
	Messages []message `json:"messages"`
	Stream   bool      `json:"stream"`
}

func (a *Agent) Run(ctx context.Context, input agents.AgentInput, emit agents.EmitFunc) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	cfg, err := a.loadConfig()
	if err != nil {
		return err
	}
	if input.Action != "" && input.Action != agents.AgentActionMessage {
		return errors.New("direct: unsupported agent action")
	}
	if len(input.Attachments) > 0 || len(input.Skills) > 0 {
		return errors.New("direct: attachments and skills are unsupported")
	}

	model, _ := input.Metadata["model"].(string)
	model = strings.TrimSpace(model)
	if model == "" {
		model = cfg.model
	}
	if model == "" {
		options, err := a.discoverModels(ctx, cfg)
		if err != nil {
			return err
		}
		model = options.DefaultModel
	}
	if model == "" {
		return errors.New("direct: select a model or set THREAVE_DIRECT_MODEL")
	}

	// Direct has no Threave runtime tools. Its system message describes its capabilities.
	input.Context = ""
	prompt := input.ProviderMessage()
	if history, _ := input.Metadata["direct_history"].(string); strings.TrimSpace(history) != "" {
		prompt = "<conversation_history>\n" + history + "\n</conversation_history>\n\n" + prompt
	}
	body, err := json.Marshal(completionRequest{
		Model: model,
		Messages: []message{
			{Role: "system", Content: instructions},
			{Role: "user", Content: prompt},
		},
		Stream: true,
	})
	if err != nil {
		return errors.New("direct: cannot encode chat completion request")
	}

	if err := emit(ctx, agents.AgentEvent{
		Type: "agent.run.started", Role: "assistant", Status: "started",
		Payload: map[string]any{"agent_type": Type},
	}); err != nil {
		return err
	}
	resp, err := a.request(ctx, cfg, http.MethodPost, "/chat/completions", "text/event-stream", bytes.NewReader(body))
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	if err := streamCompletion(ctx, resp.Body, cfg.apiKey, emit); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return emit(ctx, agents.AgentEvent{
		Type: "agent.run.completed", Role: "assistant", Status: "completed",
		Payload: map[string]any{"agent_type": Type},
	})
}

func (a *Agent) request(ctx context.Context, cfg config, method, path, accept string, body io.Reader) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, method, cfg.baseURL+path, body)
	if err != nil {
		return nil, fmt.Errorf("direct: cannot create request for %s", path)
	}
	req.Header.Set("Accept", accept)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if cfg.apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.apiKey)
	}

	resp, err := a.client.Do(req)
	if err != nil {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		return nil, fmt.Errorf("direct: request for %s failed", path)
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		resp.Body.Close()
		return nil, fmt.Errorf("direct: provider returned HTTP %d for %s", resp.StatusCode, path)
	}
	return resp, nil
}

func hasAPIError(raw json.RawMessage) bool {
	return len(raw) > 0 && string(raw) != "null"
}
