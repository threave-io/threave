package controlcli

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

type goalResponse struct {
	Goal json.RawMessage `json:"goal"`
}

func (c CLI) sessionGoal(ctx context.Context, server, format string, args []string) error {
	if len(args) < 2 || strings.TrimSpace(args[1]) == "" || strings.HasPrefix(args[1], "-") {
		return usageError("usage: threave sessions goal show|set|start|pause|resume|clear <session-id> [objective]")
	}
	action := args[0]
	switch action {
	case "set":
		if len(args) != 3 || strings.TrimSpace(args[2]) == "" {
			return usageError("usage: threave sessions goal set <session-id> <objective>")
		}
	case "show", "start", "pause", "resume", "clear":
		if len(args) != 2 {
			return usageError("usage: threave sessions goal %s <session-id>", action)
		}
	default:
		return usageError("unknown sessions goal command %q", action)
	}

	target := server + "/api/sessions/" + url.PathEscape(args[1]) + "/goal"
	var current goalResponse
	if err := c.doJSON(ctx, http.MethodGet, target, nil, &current); err != nil {
		return err
	}
	if action == "show" {
		return c.renderValue(format, "goal", current)
	}

	var goal *struct {
		Revision int64 `json:"revision"`
	}
	if err := json.Unmarshal(current.Goal, &goal); err != nil {
		return transportError("decode Threave goal: %v", err)
	}
	var revision int64
	if goal != nil {
		if goal.Revision <= 0 {
			return transportError("Threave goal has no valid revision")
		}
		revision = goal.Revision
	}

	var result goalResponse
	var err error
	switch action {
	case "set":
		err = c.doJSON(ctx, http.MethodPut, target, map[string]any{"objective": args[2], "revision": revision}, &result)
	case "clear":
		target += "?revision=" + strconv.FormatInt(revision, 10)
		err = c.doJSON(ctx, http.MethodDelete, target, nil, &result)
	default:
		err = c.doJSON(ctx, http.MethodPost, target+"/"+action, map[string]int64{"revision": revision}, &result)
	}
	if err != nil {
		return err
	}
	return c.renderValue(format, "goal", result)
}
