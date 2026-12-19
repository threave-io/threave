// Package telegram connects a dedicated bot to a private session chat.
package telegram

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"math/rand/v2"
	"mime/multipart"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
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
var dialFailure = fmt.Errorf("Connection could not be established. %w", unreachable)
var unsupported = errors.New("Telegram rejected this request.")

type floodWait struct{ delay time.Duration }

func (*floodWait) Error() string { return "Telegram rate limit reached." }

type requestRejected struct{ reason error }

func (e *requestRejected) Error() string { return e.reason.Error() }
func (e *requestRejected) Unwrap() error { return e.reason }

func sendRejected(err error) bool {
	var rejected *requestRejected
	return errors.As(err, &rejected)
}

func retryDelay(err error, attempt int) (time.Duration, bool) {
	var flood *floodWait
	if errors.As(err, &flood) && flood.delay > 0 {
		return flood.delay, true
	}
	if flood == nil && !errors.Is(err, unreachable) {
		return 0, false
	}
	// Equal jitter keeps retries spread out while keeping a minimum delay.
	limit := min(30*time.Second, 500*time.Millisecond<<min(attempt, 6))
	return limit/2 + rand.N(limit/2), true
}

func safeSendRetry(err error) bool {
	var flood *floodWait
	return errors.As(err, &flood)
}

type fields = map[string]any

func (b bot) call(ctx context.Context, method string, data fields, out any) error {
	body, err := json.Marshal(data)
	if err != nil {
		return unsupported
	}
	return b.post(ctx, method, "application/json", body, out)
}

func (b bot) photo(ctx context.Context, chat int64, muted bool, data []byte, out any) error {
	var buf bytes.Buffer
	writer := multipart.NewWriter(&buf)
	writer.WriteField("chat_id", strconv.FormatInt(chat, 10))
	writer.WriteField("disable_notification", strconv.FormatBool(muted))
	name := "photo.jpg"
	if http.DetectContentType(data) == "image/png" {
		name = "photo.png"
	}
	part, err := writer.CreateFormFile("photo", name)
	if err != nil {
		return err
	}
	if _, err = part.Write(data); err != nil {
		return err
	}
	if err = writer.Close(); err != nil {
		return err
	}
	return b.post(ctx, "sendPhoto", writer.FormDataContentType(), buf.Bytes(), out)
}

func (b bot) post(ctx context.Context, method, media string, body []byte, out any) error {
	req, err := http.NewRequestWithContext(ctx, "POST", b.base+method, bytes.NewReader(body))
	if err != nil {
		return invalidConfig
	}
	req.Header.Set("Content-Type", media)
	res, err := client.Do(req)
	if err != nil {
		// A failed dial happens before any request bytes reach Telegram.
		// Discard the original URL because it contains the bot token.
		var op *net.OpError
		if errors.As(err, &op) && op.Op == "dial" {
			return dialFailure
		}
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return unreachable
	}
	defer res.Body.Close()
	var envelope struct {
		OK         *bool
		Result     json.RawMessage
		ErrorCode  int `json:"error_code"`
		Parameters struct {
			RetryAfter int64 `json:"retry_after"`
		}
	}
	decodeErr := json.NewDecoder(io.LimitReader(res.Body, 4<<20)).Decode(&envelope)
	code := res.StatusCode
	if code == http.StatusOK && decodeErr == nil && envelope.OK != nil && !*envelope.OK {
		code = envelope.ErrorCode
	}
	switch code {
	case 409:
		return &requestRejected{errors.New("Another poller or webhook owns this bot.")}
	case 429:
		seconds, _ := strconv.ParseInt(res.Header.Get("Retry-After"), 10, 64)
		seconds = max(seconds, envelope.Parameters.RetryAfter)
		delay := time.Duration(min(max(seconds, 0), math.MaxInt64/int64(time.Second))) * time.Second
		if date, err := http.ParseTime(res.Header.Get("Retry-After")); err == nil {
			delay = max(delay, time.Until(date))
		}
		return &floodWait{delay: delay}
	case 401, 403:
		return &requestRejected{errors.New("Telegram rejected the bot credentials or access.")}
	case 408:
		return unreachable
	}
	if code >= 400 && code < 500 {
		return &requestRejected{unsupported}
	}
	if res.StatusCode >= 300 && res.StatusCode < 400 {
		return unsupported
	}
	if res.StatusCode != http.StatusOK || decodeErr != nil || envelope.OK == nil || !*envelope.OK {
		return unreachable
	}
	if out != nil && (bytes.Equal(envelope.Result, []byte("null")) || json.Unmarshal(envelope.Result, out) != nil) {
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
