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
	Mode      string `json:"mode,omitempty"`
	State     string `json:"state"`
	Name      string `json:"name,omitempty"`
	Username  string `json:"username,omitempty"`
	Sender    int64  `json:"sender_id,omitempty"`
	Code      string `json:"code,omitempty"`
	Expires   int64  `json:"expires,omitempty"`
	Since     int64  `json:"since,omitempty"`
	Error     string `json:"error,omitempty"`
	Uncertain int    `json:"uncertain,omitempty"`
	LastPoll  int64  `json:"last_poll,omitempty"`
}
type Service struct {
	ctx           context.Context
	db            *store.Store
	stream        *events.Service
	runs          *session.Manager
	dir, endpoint string
	Dispatch      func(store.QueuedMessage) error
	mu            sync.Mutex
	workers       map[string]*worker
}
type worker struct {
	sendMu   sync.Mutex
	lastSend time.Time
	*Service
	bot
	binding store.TelegramBinding
	status  Status
	cancel  context.CancelFunc
	done    chan struct{}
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
	w := &worker{Service: s, bot: client, binding: b, status: st, cancel: cancel, done: make(chan struct{})}
	s.workers[b.ID] = w
	go func() {
		defer close(w.done)
		defer cancel()
		var err error
		if w.base == "" {
			var c credentials
			var me identity
			w.bot, c, me, err = s.open(ctx, st.Name)
			if err == nil && (c.Sender != st.Sender || me.ID != b.BotID) {
				err = invalidConfig
			}
		}
		if err == nil && announce {
			// Only announce a new confirmation. Restarting or resuming a worker
			// must never repeat this message.
			err = w.send(ctx, "connected", "Connected to Threave. Send a text message now. Messages sent before confirmation weren’t run.")
		}
		if err == nil {
			err = w.serve(ctx)
		}
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			st.State = "failed"
			st.Error = err.Error()
			if st.Code != "" {
				st.State = "expired"
				st.Code = ""
			}
			if errors.Is(err, archived) && st.State != "expired" {
				st.State = "paused"
			}
			_ = s.save(s.ctx, b.ID, st)
		}
	}()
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
	if action == "mirror" && (st.State == "connected" || st.State == "matched" || st.State == "paused") {
		if name != "off" && name != "replies" && name != "conversation" {
			return Status{}, invalid
		}
		if err := s.db.SetTelegramMirroring(ctx, b.ID, name); err != nil {
			return Status{}, storage
		}
		st.Mode = name
		return st, nil
	}
	if action == "" {
		if st.State == "matched" && st.Expires <= time.Now().Unix() {
			st.State = "expired"
			st.Error = "Pairing expired. Disconnect and pair again."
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
	}
	if action == "disconnect" {
		if err = s.db.DeleteTelegramBinding(ctx, b.ID); err != nil {
			return Status{}, storage
		}
		return Status{State: "disconnected"}, nil
	}
	wasArchived := st.Error == archived.Error()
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
		st.Since = time.Now().Unix()
		st.Expires = 0
	}
	if err = s.save(ctx, b.ID, st); err != nil {
		return Status{}, storage
	}
	if st.State == "connected" {
		s.launch(b, st, bot{}, action == "confirm")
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
		Forward json.RawMessage `json:"forward_origin"`
	}
}

func (w *worker) serve(ctx context.Context) error {
	if w.status.State != "connected" {
		return w.poll(ctx)
	}
	child, cancel := context.WithCancel(ctx)
	defer cancel()
	result := make(chan error, 2)
	go func() { result <- w.render(child) }()
	go func() { result <- w.poll(child) }()
	err := <-result
	cancel()
	<-result
	return err
}
func (w *worker) poll(ctx context.Context) error {
	b := w.binding
	st := w.status
	for {
		if st.State == "pairing" && time.Now().Unix() >= st.Expires {
			return errors.New("Pairing expired.")
		}
		var batch []update
		if err := w.call(ctx, "getUpdates", fields{"offset": b.Offset, "timeout": 15, "allowed_updates": []string{"message"}}, &batch); err != nil {
			return err
		}
		sess, err := w.db.GetSession(ctx, b.SessionID)
		if err != nil {
			return storage
		}
		if sess.ArchivedAt != nil {
			return archived
		}
		st.LastPoll = time.Now().Unix()
		for _, u := range batch {
			if u.ID < b.Offset {
				continue
			}
			b.Offset = u.ID + 1
			m := u.Message
			text := strings.TrimSpace(m.Text)
			authorized := !m.From.IsBot && m.From.ID == st.Sender && m.Chat.Type == "private" && m.Chat.ID == st.Sender && m.Forward == nil
			if authorized && st.State == "pairing" && st.LastPoll < st.Expires && (text == st.Code || text == "/start "+st.Code) {
				st.State = "matched"
				st.Code = ""
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				if err = w.send(ctx, "matched", "Pairing code accepted. Return to Threave → Settings → Telegram and select Confirm chat. Wait for the connected message before sending a request."); err != nil {
					st.Error = err.Error()
				}
				if err = w.save(ctx, b.ID, st); err != nil {
					return storage
				}
				return nil
			}
			if authorized && text == "/start" && st.State == "pairing" {
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				if err = w.send(ctx, fmt.Sprintf("start-%d", u.ID), "Send the pairing code shown in Threave → Settings → Telegram."); err != nil {
					return err
				}
				continue
			}
			if !authorized || st.State != "connected" || m.Date < st.Since || strings.HasPrefix(text, "/start ") {
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				continue
			}
			key := fmt.Sprintf("update-%d", u.ID)
			if text == "/start" {
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				if err = w.send(ctx, key, "Already connected to Threave. Send a text message to continue."); err != nil {
					return err
				}
				continue
			}
			if text == "/cancel" || text == "" {
				run, err := w.db.TelegramActiveRun(ctx, b.ID)
				if err != nil {
					return storage
				}
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				msg := "Only text messages are supported."
				if text == "/cancel" {
					msg = "No active Telegram turn."
					if run != "" && w.runs.CancelRun(b.SessionID, run, session.Cancellation{Source: "telegram", Reason: "Cancelled from Telegram"}) == nil {
						msg = "Cancellation requested."
					}
				}
				if err = w.send(ctx, key, msg); err != nil {
					return err
				}
				continue
			}
			busy := w.runs.Active(b.SessionID)
			q, err := w.db.EnqueueMessage(ctx, store.EnqueueMessageParams{SessionID: b.SessionID, Content: text, TelegramBinding: b.ID, TelegramUpdate: u.ID, MaxPending: 5})
			if errors.Is(err, store.ErrInvalidArgument) {
				if err = w.db.AdvanceTelegramUpdate(ctx, b.ID, u.ID); err != nil {
					return storage
				}
				if err = w.send(ctx, key, "Message rejected. Check the session queue in Threave."); err != nil {
					return err
				}
				continue
			}
			if err != nil || w.Dispatch == nil || w.Dispatch(q) != nil {
				return storage
			}
			if busy {
				if err = w.send(ctx, key, "Queued in Threave."); err != nil {
					return err
				}
			}
		}
		if err = w.save(ctx, b.ID, st); err != nil {
			return storage
		}
	}
}
