// Package telegram connects a dedicated bot to a private session chat.
package telegram

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"time"
)

type credentials struct {
	Token  string `json:"token"`
	Sender int64  `json:"sender_id"`
}

var alias = regexp.MustCompile("^[a-zA-Z0-9_-]{1,50}$")
var tokenPattern = regexp.MustCompile("^[0-9]+:[a-zA-Z0-9_-]+$")
var invalidConfig = errors.New("Check the bot name, token, sender ID and private file permissions on the server.")

func readCredentials(dir, name string) (credentials, error) {
	var c credentials
	if !alias.MatchString(name) {
		return c, invalidConfig
	}
	path := filepath.Join(dir, name+".json")
	info, err := os.Lstat(path)
	if err != nil || !info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() > 4096 {
		return c, invalidConfig
	}
	data, err := os.ReadFile(path)
	if err != nil || json.Unmarshal(data, &c) != nil || !tokenPattern.MatchString(c.Token) || c.Sender <= 0 {
		return credentials{}, invalidConfig
	}
	return c, nil
}

type bot struct{ base string }

var client = &http.Client{Timeout: 35 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
var unreachable = errors.New("Telegram request failed. Check the connection and bot token.")
var unsupported = errors.New("Telegram rejected this request.")

type fields = map[string]any

func (b bot) call(ctx context.Context, method string, data fields, out any) error {
	body, err := json.Marshal(data)
	if err != nil {
		return unreachable
	}
	req, err := http.NewRequestWithContext(ctx, "POST", b.base+method, bytes.NewReader(body))
	if err != nil {
		return unreachable
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return unreachable
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 409:
		return errors.New("Another poller or webhook owns this bot.")
	case 429:
		return errors.New("Telegram rate limit reached. Wait before resuming.")
	case 400, 404:
		return unsupported
	}
	var envelope struct {
		OK     bool
		Result json.RawMessage
	}
	if res.StatusCode != 200 || json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&envelope) != nil || !envelope.OK {
		return unreachable
	}
	if out != nil && json.Unmarshal(envelope.Result, out) != nil {
		return unreachable
	}
	return nil
}

type identity struct {
	ID       int64
	Username string
	IsBot    bool `json:"is_bot"`
}

func (s *Service) open(ctx context.Context, name string) (bot, credentials, identity, error) {
	c, err := readCredentials(s.dir, name)
	var me identity
	if err != nil {
		return bot{}, c, me, err
	}
	b := bot{s.endpoint + "/bot" + c.Token + "/"}
	if err = b.call(ctx, "getMe", fields{}, &me); err != nil {
		return b, c, me, err
	}
	if !me.IsBot || me.ID <= 0 || me.Username == "" {
		return b, c, me, invalidConfig
	}
	var hook struct{ URL string }
	if err = b.call(ctx, "getWebhookInfo", fields{}, &hook); err != nil {
		return b, c, me, err
	}
	if hook.URL != "" {
		return b, c, me, errors.New("This bot already has a webhook. Use a dedicated bot.")
	}
	return b, c, me, nil
}
