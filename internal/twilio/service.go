package twilio

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/threave-io/threave/internal/store"
)

type Status struct {
	Groups        bool   `json:"groups"`
	State         string `json:"state"`
	Available     bool   `json:"available"`
	Name          string `json:"name,omitempty"`
	Conversations int    `json:"conversations"`
	Pending       int    `json:"pending"`
	Failed        int    `json:"failed"`
	Uncertain     int    `json:"uncertain"`
	LastReceived  int64  `json:"last_received,omitempty"`
	LastSent      int64  `json:"last_sent,omitempty"`
	Error         string `json:"error,omitempty"`
}

type Service struct {
	ctx      context.Context
	db       *store.Store
	maxDepth int
	wake     chan struct{}

	manageMu   sync.Mutex
	available  atomic.Bool
	dispatchMu sync.RWMutex
	dispatch   func(store.QueuedMessage) error

	load     func(string) (Config, error)
	validate func(Config, *http.Request) (Inbound, error)
	direct   func(Config, context.Context, string) error
	send     func(Config, context.Context, string, string) (string, error)
}

func New(ctx context.Context, db *store.Store, maxLineageDepth int) *Service {
	return &Service{ctx: ctx, db: db, maxDepth: maxLineageDepth, wake: make(chan struct{}, 1),
		load: LoadConfig, validate: Config.Validate, direct: Config.CheckDirect, send: Config.Send}
}

func (s *Service) Kind() string { return "twilio" }

func (s *Service) SetDispatch(dispatch func(store.QueuedMessage) error) {
	s.dispatchMu.Lock()
	s.dispatch = dispatch
	s.dispatchMu.Unlock()
	s.notify()
}

func (s *Service) Start() error {
	s.manageMu.Lock()
	defer s.manageMu.Unlock()
	if s.available.Load() {
		return nil
	}
	port := strings.TrimSpace(os.Getenv("THREAVE_TWILIO_PORT"))
	if port == "" {
		return s.db.RecoverTwilio(s.ctx)
	}
	n, err := strconv.Atoi(port)
	if err != nil || n < 1 || n > 65535 {
		return errors.New("THREAVE_TWILIO_PORT must be a port number between 1 and 65535")
	}
	listener, err := net.Listen("tcp4", net.JoinHostPort("127.0.0.1", strconv.Itoa(n)))
	if err != nil {
		return fmt.Errorf("bind Twilio webhook listener: %w", err)
	}
	if err := s.db.RecoverTwilio(s.ctx); err != nil {
		_ = listener.Close()
		return fmt.Errorf("recover Twilio work: %w", err)
	}
	server := &http.Server{
		Handler: s.webhookHandler(), ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second, IdleTimeout: 30 * time.Second,
	}
	workerCtx, stopWorker := context.WithCancel(s.ctx)
	s.available.Store(true)
	go func() {
		defer s.available.Store(false)
		defer stopWorker()
		if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Print("Twilio webhook listener stopped unexpectedly")
		}
	}()
	go func() {
		<-workerCtx.Done()
		_ = server.Close()
	}()
	go s.runWorker(workerCtx)
	return nil
}

func (s *Service) ManageChannel(ctx context.Context, sessionID, action, name string) (any, error) {
	s.manageMu.Lock()
	defer s.manageMu.Unlock()
	if _, err := s.db.GetSession(ctx, sessionID); err != nil {
		return nil, err
	}
	current, err := s.db.TwilioStatus(ctx, sessionID)
	if err != nil {
		return nil, err
	}
	available := s.available.Load()
	switch action {
	case "":
		// Return the current status below.
	case "connect", "resume":
		if !available {
			return nil, errors.New("Twilio webhook listener is unavailable. Set THREAVE_TWILIO_PORT and start Threave.")
		}
		if action == "resume" {
			if current.State == "disconnected" {
				return nil, errors.New("Connect Twilio before resuming it.")
			}
			if _, err := s.boundConfig(current.Name, current.Identity); err != nil {
				return nil, err
			}
			err = s.db.SetTwilioBindingState(ctx, current.ID, "connected", s.maxDepth)
		} else {
			name = strings.TrimSpace(name)
			cfg, cfgErr := s.load(name)
			if cfgErr != nil {
				return nil, cfgErr
			}
			conversations := make([]string, 0, len(cfg.AllowedConversations))
			for sid := range cfg.AllowedConversations {
				conversations = append(conversations, sid)
			}
			err = s.db.ConnectTwilio(ctx, sessionID, name, cfg.Identity(), conversations, s.maxDepth)
		}
	case "pause":
		err = s.db.SetTwilioBindingState(ctx, current.ID, "paused", s.maxDepth)
	case "disconnect":
		err = s.db.SetTwilioBindingState(ctx, current.ID, "disconnected", s.maxDepth)
	default:
		return nil, errors.New("Unknown Twilio channel action.")
	}
	if err != nil {
		return nil, err
	}
	if action != "" {
		s.notify()
		current, err = s.db.TwilioStatus(ctx, sessionID)
		if err != nil {
			return nil, err
		}
	}
	status := Status{
		State: current.State, Available: available, Name: current.Name, Conversations: current.Conversations,
		Pending: current.Pending, Failed: current.Failed, Uncertain: current.Uncertain,
		LastReceived: current.LastReceived, LastSent: current.LastSent, Error: current.Error,
	}
	if current.State != "disconnected" {
		if !available {
			status.State = "failed"
			status.Error = "Twilio webhook listener is unavailable."
		} else if cfg, err := s.boundConfig(current.Name, current.Identity); err != nil {
			status.State = "failed"
			status.Error = err.Error()
		} else {
			status.Groups = cfg.GroupAddress != ""
		}
	}
	return status, nil
}

func (s *Service) boundConfig(name, identity string) (Config, error) {
	cfg, err := s.load(name)
	if err != nil {
		return Config{}, err
	}
	if cfg.Identity() != identity {
		return Config{}, errors.New("Twilio configuration changed. Review it, then disconnect and reconnect to use the new settings.")
	}
	return cfg, nil
}

func (s *Service) webhookHandler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("POST /twilio/{name}", s.webhook)
	return mux
}

func (s *Service) webhook(w http.ResponseWriter, r *http.Request) {
	binding, err := s.db.TwilioBindingByName(r.Context(), r.PathValue("name"))
	if errors.Is(err, store.ErrNotFound) {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		http.Error(w, "Webhook unavailable", http.StatusServiceUnavailable)
		return
	}
	cfg, err := s.boundConfig(binding.Name, binding.Identity)
	if err != nil {
		http.Error(w, "Webhook unavailable", http.StatusServiceUnavailable)
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxWebhookBytes)
	inbound, err := s.validate(cfg, r)
	if errors.Is(err, ErrIgnore) {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if err != nil {
		http.Error(w, "Invalid webhook", http.StatusForbidden)
		return
	}
	if body := strings.TrimSpace(inbound.Body); body != "" {
		err := s.db.SaveTwilioInbound(r.Context(), binding.ID, binding.Identity, inbound.ConversationSID, inbound.MessageSID, body, inbound.Author, inbound.GroupParticipant)
		if err != nil {
			http.Error(w, "Webhook unavailable", http.StatusServiceUnavailable)
			return
		}
		s.notify()
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Service) notify() {
	select {
	case s.wake <- struct{}{}:
	default:
	}
}
