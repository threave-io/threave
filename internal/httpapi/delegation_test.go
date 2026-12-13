package httpapi

import (
	"context"
	"fmt"
	"net/http"
	"testing"

	"github.com/threave-io/threave/internal/agents"
	"github.com/threave-io/threave/internal/store"
)

func TestDelegationSettingsAndChildDefaults(t *testing.T) {
	ctx := context.Background()
	workspace := t.TempDir()
	codex := optionsAgent{agentType: "codex"}
	direct := optionsAgent{agentType: "direct", options: agents.Options{
		DefaultModel: "preferred",
		Models:       []agents.ModelOption{{ID: "preferred"}, {ID: "override"}},
	}}
	db, events, runs, _ := newIntegrationAPIWithWorkdir(t, ctx, workspace, codex)
	registry, err := agents.NewRegistry(codex, direct)
	if err != nil {
		t.Fatal(err)
	}
	handler := NewRouter(Dependencies{Store: db, Events: events, Runs: runs, Agents: registry, Workdir: workspace})

	for _, policy := range []string{
		`{}`, `{"mode":"other"}`, `{"mode":"auto","agent":"unknown"}`,
		`{"mode":"auto","max_concurrent":0}`, `{"mode":"auto","max_concurrent":1.5}`,
		`{"mode":"auto","agent":"direct","thinking":"high"}`,
		`{"mode":"auto","agent":"direct","model":"unknown"}`,
	} {
		bad := postJSON(handler, "/api/sessions", fmt.Sprintf(`{"agent_type":"codex","agent_options":{"delegation":%s}}`, policy))
		if bad.Code != http.StatusBadRequest {
			t.Fatalf("invalid policy %s returned %d: %s", policy, bad.Code, bad.Body)
		}
	}

	unsupported := postJSON(handler, "/api/runs", `{"agent_type":"direct","prompt":"task","agent_options":{"direct":{"model":"preferred","thinking":"high"}}}`)
	if unsupported.Code != http.StatusBadRequest {
		t.Fatalf("direct accepted a non-model option: %d %s", unsupported.Code, unsupported.Body)
	}

	root := postJSON(handler, "/api/sessions", `{"agent_type":"codex","agent_options":{"codex":{"permission_policy":"bypass"},"delegation":{"mode":"encouraged","agent":"direct","model":"preferred","max_concurrent":2,"prefer_threave":false}}}`)
	if root.Code != http.StatusCreated {
		t.Fatalf("create parent: %d %s", root.Code, root.Body)
	}
	var parent createSessionResponse
	decodeJSON(t, root, &parent)
	parentPath := "/api/sessions/" + parent.SessionID
	update := putJSON(handler, parentPath+"/agent-options/runtime", `{"options":{"codex":{"model":"root-model"}}}`)
	if update.Code != http.StatusOK {
		t.Fatalf("update runtime settings: %d %s", update.Code, update.Body)
	}

	session, err := db.GetSession(ctx, parent.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	metadata, requested, err := submitOptionsMetadata("codex", session.AgentOptions, &submitAgentOptions{Codex: &submitCodexOptions{Model: "followup"}})
	if err != nil {
		t.Fatal(err)
	}
	delegation, ok := metadata["delegation_options"].(map[string]any)
	if !ok || delegation["prefer_threave"] != false || delegation["model"] != "preferred" || requested["delegation"] == nil {
		t.Fatalf("follow-up lost delegation settings: %v", metadata)
	}

	childBody := fmt.Sprintf(`{"request_id":"policy-default","parent_session_id":%q,"prompt":"child task"}`, parent.SessionID)
	child := postJSON(handler, "/api/runs", childBody)
	if child.Code != http.StatusAccepted {
		t.Fatalf("create child: %d %s", child.Code, child.Body)
	}
	var receipt runReceiptResponse
	decodeJSON(t, child, &receipt)
	checkChildOptions := func(id, agentType, model string) {
		t.Helper()
		session, err := db.GetSession(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		options := decodeTestAgentOptions(t, session.AgentOptions)
		if session.AgentType != agentType || options[agentType]["model"] != model || options["delegation"] != nil {
			t.Fatalf("unexpected child agent or settings: %s %v", session.AgentType, options)
		}
	}
	checkChildOptions(receipt.SessionID, "direct", "preferred")
	if resolved := receipt.ResolvedOptions.(map[string]any); resolved["model"] != "preferred" {
		t.Fatalf("direct model did not reach agent metadata: %v", resolved)
	}
	waitFor(t, func() bool {
		run, err := db.GetRun(ctx, receipt.RunID)
		return err == nil && run.Status == "completed"
	})

	for _, override := range []struct {
		fields, agentType, model string
	}{
		{`"agent_options":{"direct":{"model":"override"}}`, "direct", "override"},
		{`"agent_type":"codex"`, "codex", "root-model"},
	} {
		child := postJSON(handler, "/api/sessions", fmt.Sprintf(`{"parent_session_id":%q,%s}`, parent.SessionID, override.fields))
		if child.Code != http.StatusCreated {
			t.Fatalf("create child with override: %d %s", child.Code, child.Body)
		}
		var created createSessionResponse
		decodeJSON(t, child, &created)
		checkChildOptions(created.SessionID, override.agentType, override.model)
	}

	update = patchJSON(handler, parentPath, `{"agent_options":{"delegation":{"mode":"disabled"}}}`)
	if update.Code != http.StatusOK {
		t.Fatalf("disable delegation: %d %s", update.Code, update.Body)
	}
	session, err = db.GetSession(ctx, parent.SessionID)
	if err != nil {
		t.Fatal(err)
	}
	if options := decodeTestAgentOptions(t, session.AgentOptions); options["codex"]["permission_policy"] != "bypass" {
		t.Fatalf("delegation update changed unrelated permissions: %v", options)
	}
	replay := postJSON(handler, "/api/runs", childBody)
	if replay.Code != http.StatusAccepted {
		t.Fatalf("retry reserved child: %d %s", replay.Code, replay.Body)
	}
	var repeated runReceiptResponse
	decodeJSON(t, replay, &repeated)
	if repeated.RunID != receipt.RunID {
		t.Fatalf("retry created a different run: %s", repeated.RunID)
	}
	for _, request := range []struct{ path, body string }{
		{"/api/runs", fmt.Sprintf(`{"parent_session_id":%q,"prompt":"new child"}`, parent.SessionID)},
		{"/api/sessions", fmt.Sprintf(`{"parent_session_id":%q}`, parent.SessionID)},
	} {
		if blocked := postJSON(handler, request.path, request.body); blocked.Code != http.StatusBadRequest {
			t.Fatalf("disabled parent accepted a child: %d %s", blocked.Code, blocked.Body)
		}
	}
}

func TestDelegationThinkingDefaultsForSameProvider(t *testing.T) {
	parent := store.Session{
		ID: "parent", AgentType: "pi",
		AgentOptions: []byte(`{"pi":{"model":"parent-model","thinking_level":"low"},"delegation":{"mode":"auto","model":"preferred","thinking":"high"}}`),
	}
	policy, err := sessionDelegation(parent)
	if err != nil {
		t.Fatal(err)
	}
	raw, applied, err := childAgentOptions(parent, policy, "pi", &createAgentOptions{Pi: &runtimePiOptions{Model: "explicit"}})
	if err != nil || !applied {
		t.Fatalf("apply child defaults: %v", err)
	}
	options := decodeTestAgentOptions(t, raw)
	if options["pi"]["model"] != "explicit" || options["pi"]["thinking_level"] != "high" || options["delegation"] != nil {
		t.Fatalf("unexpected child options: %v", options)
	}
}
