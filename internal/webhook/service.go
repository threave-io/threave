// Package webhook receives inbound-only session messages on an isolated listener.
package webhook

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/threave-io/threave/internal/store"
)

const maxBody = 32 << 10

type Service struct {
	ctx      context.Context
	db       *store.Store
	dispatch func(store.QueuedMessage) error
	base     string
}

func New(ctx context.Context, db *store.Store) *Service          { return &Service{ctx: ctx, db: db} }
func (*Service) Kind() string                                    { return "webhook" }
func (s *Service) SetDispatch(f func(store.QueuedMessage) error) { s.dispatch = f }

func (s *Service) Start() error {
	port := os.Getenv("THREAVE_WEBHOOK_PORT")
	if port == "" {
		return nil
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return errors.New("invalid THREAVE_WEBHOOK_PORT")
	}
	addr := "127.0.0.1:" + strconv.Itoa(n)
	base, err := webhookBase(os.Getenv("THREAVE_WEBHOOK_BASE_URL"), addr)
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", addr)
	if err != nil {
		return err
	}
	s.base = base
	server := &http.Server{Handler: s, ReadTimeout: 10 * time.Second, WriteTimeout: 15 * time.Second, IdleTimeout: 30 * time.Second, MaxHeaderBytes: 16 << 10}
	context.AfterFunc(s.ctx, func() { server.Close() })
	go func() {
		if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Printf("webhook listener stopped: %v", err)
		}
	}()
	return nil
}

func webhookBase(origin, addr string) (string, error) {
	if origin == "" {
		return "http://" + addr, nil
	}
	u, err := url.Parse(origin)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || (u.Path != "" && u.Path != "/") || strings.ContainsAny(origin, "?#") {
		return "", errors.New("THREAVE_WEBHOOK_BASE_URL must be an HTTPS origin")
	}
	return strings.TrimSuffix(origin, "/"), nil
}

type Status struct {
	State     string `json:"state"`
	Available bool   `json:"available"`
	URL       string `json:"url,omitempty"`
}

func (s *Service) ManageChannel(ctx context.Context, id, action, _ string) (any, error) {
	var err error
	switch action {
	case "":
	case "connect":
		if s.base == "" {
			return nil, errors.New("webhook listener unavailable")
		}
		var token [32]byte
		if _, err = rand.Read(token[:]); err != nil {
			return nil, err
		}
		err = s.db.ConnectWebhook(ctx, id, hex.EncodeToString(token[:]))
	case "disconnect":
		err = s.db.DisconnectWebhook(ctx, id)
	default:
		return nil, errors.New("unknown webhook action")
	}
	if err != nil {
		return nil, err
	}
	token, err := s.db.WebhookToken(ctx, id)
	if err != nil {
		return nil, err
	}
	status := Status{State: "disconnected", Available: s.base != ""}
	if token != "" {
		status.State = "connected"
		if status.Available {
			status.URL = s.base + "/webhooks/" + token
		}
	}
	return status, nil
}

func (s *Service) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	token, ok := strings.CutPrefix(r.URL.EscapedPath(), "/webhooks/")
	if !ok || len(token) != 64 || r.Method != http.MethodPost {
		http.NotFound(w, r)
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxBody))
	var tooLarge *http.MaxBytesError
	switch {
	case errors.As(err, &tooLarge):
		w.WriteHeader(http.StatusRequestEntityTooLarge)
		return
	case err != nil || !utf8.Valid(body) || strings.TrimSpace(string(body)) == "" || strings.ContainsRune(string(body), 0):
		http.Error(w, "expected a non-empty UTF-8 body", http.StatusBadRequest)
		return
	}
	q, err := s.db.EnqueueMessage(r.Context(), store.EnqueueMessageParams{WebhookToken: token, Content: string(body), MaxPending: 5})
	switch {
	case errors.Is(err, store.ErrNotFound):
		http.NotFound(w, r)
		return
	case errors.Is(err, store.ErrInvalidArgument):
		w.WriteHeader(http.StatusTooManyRequests)
		return
	case err != nil:
		log.Printf("webhook enqueue failed: %v", err)
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	// Dispatch already schedules the persisted prompt even if publishing the queue event fails.
	if err := s.dispatch(q); err != nil {
		log.Printf("webhook queue event failed for %s: %v", q.ID, err)
	}
	w.WriteHeader(http.StatusAccepted)
}
