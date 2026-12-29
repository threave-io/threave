package telegram

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"github.com/threave-io/threave/internal/events"
	"github.com/threave-io/threave/internal/session"
	"github.com/threave-io/threave/internal/store"
)

type Status struct {
	Mode         string `json:"mode,omitempty"`
	State        string `json:"state"`
	Name         string `json:"name,omitempty"`
	Username     string `json:"username,omitempty"`
	Sender       int64  `json:"sender_id,omitempty"`
	Code         string `json:"code,omitempty"`
	Expires      int64  `json:"expires,omitempty"`
	Since        int64  `json:"since,omitempty"`
	Error        string `json:"error,omitempty"`
	Uncertain    int    `json:"uncertain,omitempty"`
	LastPoll     int64  `json:"last_poll,omitempty"`
	LastReceived int64  `json:"last_received,omitempty"`
	NextRetry    int64  `json:"next_retry,omitempty"`
	DeliveryHealth
}
type Service struct {
	ctx           context.Context
	db            *store.Store
	stream        *events.Service
	runs          *session.Manager
	dir, endpoint string
	transcriber   Transcriber
	Dispatch      func(store.QueuedMessage) error
	mu            sync.Mutex
	workers       map[string]*worker
}
type worker struct {
	outbound chan outboundMessage
	sendMu   sync.Mutex
	lastSend time.Time
	*Service
	bot
	binding store.TelegramBinding
	status  Status
	cancel  context.CancelFunc
	done    chan struct{}

	// Manage can wait for done while holding Service.mu.
	healthMu sync.Mutex
	health   Status
	wake     chan struct{}
}

func New(ctx context.Context, db *store.Store, stream *events.Service, runs *session.Manager) *Service {
	home, _ := os.UserHomeDir()
	return &Service{ctx: ctx, db: db, stream: stream, runs: runs, dir: filepath.Join(home, ".config", "threave", "telegram"), endpoint: "https://api.telegram.org", workers: map[string]*worker{}}
}
func (s *Service) Start() error {
	s.mu.Lock()
	defer s.mu.Unlock()
	list, err := s.db.TelegramBindings(s.ctx, "")
	if err != nil {
		return err
	}
	for _, b := range list {
		var st Status
		if err = json.Unmarshal(b.Config, &st); err != nil {
			return err
		}
		if (st.State == "connected" || st.State == "pairing") && s.workers[b.ID] == nil {
			s.launch(b, st, bot{}, false)
		}
	}
	return nil
}
func (s *Service) launch(b store.TelegramBinding, st Status, client bot, announce bool) {
	ctx, cancel := context.WithCancel(s.ctx)
	w := &worker{outbound: make(chan outboundMessage), Service: s, bot: client, binding: b, status: st, cancel: cancel, done: make(chan struct{})}
	if client.base == "" && st.State == "connected" {
		w.health.State = "reconnecting"
	}
	s.workers[b.ID] = w
	go func() {
		defer close(w.done)
		defer cancel()
		runCtx := ctx
		if st.State == "pairing" {
			var stop context.CancelFunc
			runCtx, stop = context.WithDeadline(ctx, time.Unix(st.Expires, 0))
			defer stop()
		}
		err := w.run(runCtx, announce)
		if ctx.Err() != nil || err == nil {
			return
		}
		if st.State == "pairing" && errors.Is(runCtx.Err(), context.DeadlineExceeded) {
			err = errors.New("Pairing expired.")
		}
		w.fail(st, err)
	}()
}

func (w *worker) run(ctx context.Context, announce bool) error {
	// Accept durable notifications during startup outages. Only the sender
	// needs to wait for the saved bot and recipient to be verified.
	if w.status.State == "connected" {
		intake, stop := context.WithCancel(ctx)
		done := make(chan struct{})
		go func() {
			defer close(done)
			_ = w.sendExplicit(intake)
		}()
		defer func() {
			stop()
			<-done
		}()
	}
	if w.base == "" {
		for attempt := 0; ; attempt++ {
			if err := w.checkSession(ctx); err != nil {
				return err
			}
			bot, creds, me, err := w.open(ctx, w.status.Name)
			if err == nil {
				if creds.Sender != w.status.Sender || me.ID != w.binding.BotID {
					return invalidConfig
				}
				w.bot = bot
				w.healthy(0)
				break
			}
			if err = w.waitRetry(ctx, err, attempt); err != nil {
				return err
			}
		}
	}
	return w.serve(ctx, announce)
}

func (w *worker) fail(st Status, err error) {
	w.healthMu.Lock()
	st.LastPoll = max(st.LastPoll, w.health.LastPoll)
	st.LastReceived = max(st.LastReceived, w.health.LastReceived)
	st.State, st.Error = "failed", err.Error()
	if st.Code != "" {
		st.State, st.Code = "expired", ""
	} else if errors.Is(err, archived) {
		st.State = "paused"
	}
	w.health = st
	w.healthMu.Unlock()
	// The health overlay also exposes the failure if storage is unavailable.
	_ = w.save(w.ctx, w.binding.ID, st)
}

func (w *worker) healthStatus(st Status, retry bool) Status {
	w.healthMu.Lock()
	defer w.healthMu.Unlock()
	if retry && w.wake != nil {
		close(w.wake)
		w.wake = nil
		w.health.NextRetry = 0
	}
	if w.health.State != "" {
		st.State, st.Error = w.health.State, w.health.Error
		st.NextRetry = w.health.NextRetry
		if st.State == "expired" {
			st.Code = ""
		}
	}
	st.LastPoll = max(st.LastPoll, w.health.LastPoll)
	st.LastReceived = max(st.LastReceived, w.health.LastReceived)
	return st
}

func (w *worker) waitRetry(ctx context.Context, cause error, attempt int) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	delay, ok := retryDelay(cause, attempt)
	if !ok {
		return cause
	}
	var wake chan struct{}
	if !safeSendRetry(cause) {
		wake = make(chan struct{})
	}
	until := time.Now().Add(delay)
	w.healthMu.Lock()
	w.health.State, w.health.Error = "reconnecting", cause.Error()
	w.health.NextRetry = until.Add(time.Second - time.Nanosecond).Unix()
	w.wake = wake
	w.healthMu.Unlock()
	defer func() {
		w.healthMu.Lock()
		w.wake = nil
		w.health.NextRetry = 0
		w.healthMu.Unlock()
	}()

	timer := time.NewTimer(time.Until(until))
	defer timer.Stop()
	// A worker waiting to open Telegram has no renderer or sender watching
	// for archiving yet. Recheck the session during long waits.
	check := time.NewTicker(time.Second)
	defer check.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
			return ctx.Err()
		case <-wake:
			return ctx.Err()
		case <-check.C:
			if err := w.checkSession(ctx); err != nil {
				return err
			}
		}
	}
}

func (w *worker) healthy(polled int64) {
	w.healthMu.Lock()
	defer w.healthMu.Unlock()
	w.health.State, w.health.Error = "", ""
	w.health.LastPoll = max(w.health.LastPoll, polled)
}

func (w *worker) checkSession(ctx context.Context) error {
	sess, err := w.db.GetSession(ctx, w.binding.SessionID)
	if err != nil {
		return storage
	}
	if sess.ArchivedAt != nil {
		return archived
	}
	return nil
}
func (s *Service) save(ctx context.Context, id string, st Status) error {
	raw, _ := json.Marshal(st)
	return s.db.SetTelegramConfig(ctx, id, raw)
}

var archived = errors.New("Session archived.")
var storage = errors.New("Telegram state could not be saved.")

func randomID(n int) string {
	v := make([]byte, n)
	if _, err := rand.Read(v); err != nil {
		panic(err)
	}
	return hex.EncodeToString(v)
}
func (s *Service) Manage(ctx context.Context, id, action, name string) (Status, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	sess, err := s.db.GetSession(ctx, id)
	if err != nil {
		return Status{}, errors.New("Session unavailable.")
	}
	if sess.ArchivedAt != nil && action != "" && action != "disconnect" {
		return Status{}, archived
	}
	list, err := s.db.TelegramBindings(ctx, id)
	if err != nil {
		return Status{}, storage
	}
	invalid := errors.New("Connection changed. Refresh settings and try again.")
	if len(list) == 0 {
		if action == "" {
			return Status{State: "disconnected"}, nil
		}
		if action != "connect" {
			return Status{}, invalid
		}
		client, c, me, err := s.open(ctx, name)
		if err != nil {
			return Status{}, err
		}
		st := Status{State: "pairing", Name: name, Sender: c.Sender, Username: me.Username, Code: randomID(8), Expires: time.Now().Add(10 * time.Minute).Unix()}
		raw, _ := json.Marshal(st)
		b := store.TelegramBinding{ID: randomID(16), SessionID: id, BotID: me.ID, Config: raw, Cursor: sess.LastEventSeq}
		if err = s.db.CreateTelegramBinding(ctx, b); err != nil {
			return Status{}, errors.New("Could not reserve bot. Each bot can connect to one session.")
		}
		s.launch(b, st, client, false)
		return st, nil
	}
	b := list[0]
	var st Status
	if json.Unmarshal(b.Config, &st) != nil {
		return Status{}, storage
	}
	st.Uncertain = b.Uncertain
	st.Mode = b.Mode
	if action == "" || action == "retry" {
		if err := s.deliveryStatus(ctx, b.ID, &st); err != nil {
			return Status{}, err
		}
		w := s.workers[b.ID]
		if action == "retry" && (w == nil || w.healthStatus(st, false).State != "reconnecting") {
			return Status{}, invalid
		}
		if w != nil {
			st = w.healthStatus(st, action == "retry")
		}
		if st.State == "matched" && st.Expires <= time.Now().Unix() {
			st.State = "expired"
			st.Error = "Pairing expired. Disconnect and pair again."
		}
		return st, nil
	}
	if action == "mirror" && (st.State == "connected" || st.State == "matched" || st.State == "paused") {
		if name != "off" && name != "replies" && name != "conversation" {
			return Status{}, invalid
		}
		if err := s.db.SetTelegramMirroring(ctx, b.ID, name); err != nil {
			return Status{}, storage
		}
		st.Mode = name
		if w := s.workers[b.ID]; w != nil {
			st = w.healthStatus(st, false)
		}
		return st, nil
	}
	switch {
	case action == "disconnect":
	case action == "confirm" && st.State == "matched" && st.Expires > time.Now().Unix():
	case action == "pause" && st.State == "connected":
	case action == "resume" && (st.State == "paused" || st.State == "failed"):
	default:
		return Status{}, invalid
	}
	if w := s.workers[b.ID]; w != nil {
		w.cancel()
		<-w.done
		delete(s.workers, b.ID)
		// Complete the transition once its worker has been stopped, even
		// when the settings request has gone away.
		ctx = s.ctx
		if action != "disconnect" {
			// The old worker may have committed a poll or rendered events
			// after the initial read. Seed its replacement from the durable
			// checkpoint only after the worker has stopped.
			list, err = s.db.TelegramBindings(ctx, id)
			st = Status{}
			if err != nil || len(list) != 1 || list[0].ID != b.ID || json.Unmarshal(list[0].Config, &st) != nil {
				return Status{}, storage
			}
			b = list[0]
			st.LastPoll = max(st.LastPoll, w.health.LastPoll)
			st.LastReceived = max(st.LastReceived, w.health.LastReceived)
		}
	}
	if action == "disconnect" {
		if err = s.db.DeleteTelegramBinding(ctx, b.ID); err != nil {
			return Status{}, storage
		}
		return Status{State: "disconnected"}, nil
	}
	wasArchived := st.Error == archived.Error()
	// A deliberate pause discards messages received during the pause. A
	// failed connection retains its last acceptance cutoff and checkpoints.
	if action == "confirm" || action == "resume" && st.State == "paused" {
		st.Since = time.Now().Unix()
	}
	st.Error = ""
	if action == "pause" {
		st.State = "paused"
	} else {
		st.State = "connected"
		if action == "confirm" || action == "resume" && wasArchived {
			b.Cursor = sess.LastEventSeq
			b.RunID = ""
			if err := s.db.TelegramCursor(ctx, b.ID, b.Cursor, ""); err != nil {
				return Status{}, storage
			}
		}
		st.Expires = 0
	}
	if err = s.save(ctx, b.ID, st); err != nil {
		return Status{}, storage
	}
	if st.State == "connected" {
		s.launch(b, st, bot{}, action == "confirm")
		st = s.workers[b.ID].healthStatus(st, false)
	}
	return st, nil
}

type update struct {
	ID      int64 `json:"update_id"`
	Message struct {
		From identity
		Chat struct {
			ID   int64
			Type string
		}
		Date    int64
		Text    string
		Voice   *voiceMessage   `json:"voice"`
		Forward json.RawMessage `json:"forward_origin"`
	}
}

func (w *worker) serve(ctx context.Context, announce bool) error {
	if w.status.State != "connected" {
		return w.poll(ctx)
	}
	child, cancel := context.WithCancel(ctx)
	defer cancel()
	result := make(chan error, 3)
	go func() { result <- w.deliverOutbox(child) }()
	go func() {
		if announce {
			if err := w.enqueue(child, "connected", "Connected to Threave. Send a text message now. Messages sent before confirmation weren’t run."); err != nil {
				result <- err
				return
			}
		}
		result <- w.render(child)
	}()
	go func() { result <- w.poll(child) }()
	err := <-result
	cancel()
	for i := 1; i < cap(result); i++ {
		<-result
	}
	return err
}
func (w *worker) poll(ctx context.Context) error {
	b := w.binding
	st := w.status
	attempt := 0
	for {
		if err := w.checkSession(ctx); err != nil {
			return err
		}
		var batch []update
		if err := w.call(ctx, "getUpdates", fields{"offset": b.Offset, "timeout": 15, "allowed_updates": []string{"message"}}, &batch); err != nil {
			if err = w.waitRetry(ctx, err, attempt); err != nil {
				return err
			}
			attempt++
			continue
		}
		if err := w.checkSession(ctx); err != nil {
			return err
		}
		attempt = 0
		st.LastPoll = time.Now().Unix()
		w.healthy(st.LastPoll)
		var err error
		for _, u := range batch {
			if u.ID < b.Offset {
				continue
			}
			b.Offset = u.ID + 1
			m := u.Message
			text := strings.TrimSpace(m.Text)
			authorized := !m.From.IsBot && m.From.ID == st.Sender && m.Chat.Type == "private" && m.Chat.ID == st.Sender && m.Forward == nil
			if authorized && m.Voice == nil && st.State == "pairing" && st.LastPoll < st.Expires && (text == st.Code || text == "/start "+st.Code) {
				st.State = "matched"
				st.Code = ""
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				if err = w.save(ctx, b.ID, st); err != nil {
					return storage
				}
				_ = w.send(ctx, "matched", "Pairing code accepted. Return to Threave → Settings → Telegram and select Confirm chat. Wait for the connected message before sending a request.")
				return nil
			}
			if authorized && m.Voice == nil && text == "/start" && st.State == "pairing" {
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				if err = w.send(ctx, fmt.Sprintf("start-%d", u.ID), "Send the pairing code shown in Threave → Settings → Telegram."); err != nil {
					st.Error = err.Error()
				}
				continue
			}
			if !authorized || st.State != "connected" || m.Date < st.Since || (m.Voice == nil && strings.HasPrefix(text, "/start ")) {
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				continue
			}
			st.LastReceived = st.LastPoll
			w.healthMu.Lock()
			w.health.LastReceived = st.LastReceived
			w.healthMu.Unlock()
			key := fmt.Sprintf("update-%d", u.ID)
			if m.Voice != nil {
				var notice string
				text, notice = w.transcribeVoice(ctx, *m.Voice)
				if err = ctx.Err(); err != nil {
					return err
				}
				if err = w.checkSession(ctx); err != nil {
					return err
				}
				if notice != "" {
					if err = w.enqueue(ctx, key, notice); err != nil {
						return err
					}
					if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
						return storage
					}
					continue
				}
			} else if text == "/start" {
				if err = w.enqueue(ctx, key, "Already connected to Threave. Send a text message to continue."); err != nil {
					return err
				}
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				continue
			} else if text == "/cancel" || text == "" {
				run, err := w.db.TelegramActiveRun(ctx, b.ID)
				if err != nil {
					return storage
				}
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				msg := "Send a text message or a voice note."
				if text == "/cancel" {
					msg = "No active Telegram turn."
					if run != "" && w.runs.CancelRun(b.SessionID, run, session.Cancellation{Source: "telegram", Reason: "Cancelled from Telegram"}) == nil {
						msg = "Cancellation requested."
					}
				}
				if err = w.enqueue(ctx, key, msg); err != nil {
					return err
				}
				continue
			}
			busy := w.runs.Active(b.SessionID)
			params := store.EnqueueMessageParams{SessionID: b.SessionID, Content: text, TelegramBinding: b.ID, TelegramUpdate: u.ID, MaxPending: 5}
			if m.Voice != nil {
				params.VoiceDurationSeconds = &m.Voice.Duration
			}
			q, err := w.db.EnqueueMessage(ctx, params)
			if errors.Is(err, store.ErrInvalidArgument) {
				if err = w.enqueue(ctx, key, "Message rejected. Check the session queue in Threave."); err != nil {
					return err
				}
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				continue
			}
			if err != nil || w.Dispatch == nil || w.Dispatch(q) != nil {
				return storage
			}
			if busy {
				if err = w.enqueue(ctx, key, "Queued in Threave."); err != nil {
					return err
				}
			}
		}
		if err = w.save(ctx, b.ID, st); err != nil {
			return storage
		}
	}
}
