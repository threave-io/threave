package controlcli

import (
	"context"
	"flag"
	"io"
	"net/http"
	"net/url"
	"strings"
)

func (c CLI) telegram(ctx context.Context, args []string) error {
	if len(args) == 0 || args[0] != "send" {
		return usageError("usage: threave telegram send [--session ID] [--image PATH] [text|--stdin]")
	}
	fs := flag.NewFlagSet("telegram send", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	id := fs.String("session", c.Getenv("THREAVE_SESSION_ID"), "")
	image := fs.String("image", "", "")
	key := fs.String("key", "", "")
	stdin := fs.Bool("stdin", false, "")
	fs.Bool("json", false, "")
	server := fs.String("server", c.server(), "")
	if err := fs.Parse(args[1:]); err != nil {
		return usageError("%v", err)
	}
	*id = strings.TrimSpace(*id)
	if *id == "" || *id == "." || *id == ".." || strings.ContainsAny(*id, "/?#") {
		return usageError("specify --session ID or run inside a Threave session")
	}
	if len(*key) > 200 || (*key != "" && strings.TrimSpace(*key) == "") {
		return usageError("provide a nonblank Telegram key of at most 200 bytes")
	}
	text := fs.Arg(0)
	trailingJSON := fs.NArg() == 2 && fs.Arg(1) == "--json"
	if *stdin && fs.NArg() == 0 {
		data, err := io.ReadAll(io.LimitReader(c.Stdin, 32769))
		if err != nil {
			return err
		}
		text = string(data)
	} else if *stdin || (fs.NArg() > 1 && !trailingJSON) {
		return usageError("provide one quoted message or --stdin")
	}
	if (*image == "" && strings.TrimSpace(text) == "") || len(text) > 32768 {
		return usageError("provide a nonempty message up to 32 KiB")
	}
	base, _, err := parseCommonServer(nil, *server)
	if err != nil {
		return usageError("%v", err)
	}
	var receipt struct {
		Sent bool `json:"sent"`
	}
	body := map[string]any{"text": text}
	if *image != "" {
		photo, err := readChannelPhoto(*image)
		if err != nil {
			return err
		}
		body["image"] = photo
	}
	if *key != "" {
		body["key"] = *key
	}
	if run := strings.TrimSpace(c.Getenv("THREAVE_RUN_ID")); run != "" {
		body["run_id"] = run
	}
	if err := c.doJSON(ctx, http.MethodPost, base+"/api/sessions/"+url.PathEscape(*id)+"/telegram/send", body, &receipt); err != nil {
		return err
	}
	if !receipt.Sent {
		return transportError("Telegram delivery unconfirmed. Check the chat before resending.")
	}
	return writeJSON(c.Stdout, receipt)
}
