package telegram

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"strings"
	"time"

	"github.com/threave-io/threave/internal/channels"
	"github.com/threave-io/threave/internal/store"
)

func (w *worker) send(ctx context.Context, key, text string) error {
	w.sendMu.Lock()
	defer w.sendMu.Unlock()
	for i := 0; text != ""; i++ {
		if delay := time.Until(w.lastSend.Add(time.Second)); delay > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(delay):
			}
		}
		part := telegramChunk(text)
		text = text[len(part):]
		k := fmt.Sprintf("%s-%d", key, i)
		muted, err := w.db.SessionMuted(ctx, w.binding.SessionID)
		if err != nil {
			return storage
		}
		ok, err := w.db.ReserveTelegramSend(ctx, w.binding.ID, k)
		if err != nil {
			return storage
		}
		if !ok {
			continue
		}
		w.lastSend = time.Now()
		var msg struct {
			ID int64 `json:"message_id"`
		}
		if err = w.call(ctx, "sendMessage", fields{"chat_id": w.status.Sender, "text": part, "disable_notification": muted}, &msg); err != nil {
			return err
		}
		if msg.ID == 0 {
			return unreachable
		}
		if err = w.db.ConfirmTelegramSend(ctx, w.binding.ID, k, msg.ID); err != nil {
			return storage
		}
	}
	return nil
}

type payload struct {
	Trigger         string `json:"run_trigger"`
	ScheduleBinding string `json:"telegram_schedule_binding"`
	Delivery        string `json:"telegram_delivery"`
	WebBinding      string `json:"telegram_web_binding"`
	WebMode         string `json:"telegram_web_mode"`
	Run             string `json:"run_id"`
	Binding         string `json:"telegram_binding"`
	Kind            string `json:"item_type"`
	Tool            string `json:"tool"`
	Item            string `json:"item_id"`
	Text            string
	Action          string
}
type display struct {
	*worker
	run             string
	cursor          int64
	draft, item     string
	tools           []toolStatus
	last            time.Time
	dirty, disabled bool
}

func (w *worker) render(ctx context.Context) error {
	d := display{worker: w, run: w.binding.RunID, cursor: w.binding.Cursor}
	ch, stop := w.stream.Subscribe(w.binding.SessionID)
	defer func() { stop() }()
	tick := time.NewTicker(time.Second)
	defer tick.Stop()
	for {
		if err := d.catchUp(ctx); err != nil {
			return err
		}
	live:
		for {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-tick.C:
				previewCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
				_ = d.preview(previewCtx)
				cancel()
				break live
			case e, ok := <-ch:
				if !ok {
					stop()
					ch, stop = w.stream.Subscribe(w.binding.SessionID)
					break live
				}
				if e.Transient {
					if e.Type == "agent.message.delta" && e.Role == "assistant" && d.run != "" {
						var p payload
						if json.Unmarshal(e.Payload, &p) == nil && p.Run == d.run && p.Item != "" {
							if d.item != p.Item {
								d.item = p.Item
								d.draft = ""
							}
							if len(d.draft)+len(p.Text) <= 3800 {
								d.draft += p.Text
								d.dirty = true
							}
						}
					}
				} else if e.Seq > d.cursor {
					break live
				}
			}
		}
	}
}
func (d *display) preview(ctx context.Context) error {
	if d.run == "" || !d.runs.ActiveRun(d.binding.SessionID, d.run) {
		return nil
	}
	if d.draft == "" && len(d.tools) > 0 && !d.disabled && (d.dirty || time.Since(d.last) > 10*time.Second) {
		d.last = time.Now()
		d.dirty = false
		return d.showDraft(ctx, "tools", d.activity())
	}
	if d.dirty && d.draft != "" && !d.disabled {
		d.dirty = false
		return d.showDraft(ctx, d.item, d.draft)
	}
	if time.Since(d.last) > 4*time.Second {
		d.last = time.Now()
		return d.call(ctx, "sendChatAction", fields{"chat_id": d.status.Sender, "action": "typing"}, nil)
	}
	return nil
}
func (d *display) showDraft(ctx context.Context, item, text string) error {

	id := int64(crc32.ChecksumIEEE([]byte(d.run+item))) + 1
	err := d.call(ctx, "sendMessageDraft", fields{"chat_id": d.status.Sender, "draft_id": id, "text": text}, nil)
	if errors.Is(err, unsupported) {
		d.disabled = true
	} else if err != nil {
		return err
	}
	return nil
}

// Only emit fixed labels. Tool arguments, output, and arbitrary provider names
// can contain credentials or other workspace data.
type toolStatus struct{ id, label, icon string }

func (d *display) tool(p payload, e store.Event) {
	if p.Tool == "exec" || p.Tool == "wait" {
		return
	}
	label := map[string]string{"commandExecution": "Command", "mcpToolCall": "Connected tool", "webSearch": "Web search", "collabAgentToolCall": "Agent", "imageGeneration": "Image generation", "fileChange": "File change"}[p.Kind]
	if label == "" {
		label = "Tool"
	}
	icon := "◷"
	if strings.HasSuffix(e.Type, ".completed") {
		icon = "✓"
		if e.Status != store.EventStatusCompleted {
			icon = "×"
		}
	}
	d.dirty = true
	for i := range d.tools {
		if p.Item != "" && d.tools[i].id == p.Item {
			d.tools[i].icon = icon
			return
		}
	}
	if len(d.tools) >= 6 {
		d.tools = d.tools[1:]
	}
	d.tools = append(d.tools, toolStatus{p.Item, label, icon})
}
func (d *display) activity() string {
	var lines []string
	for _, t := range d.tools {
		lines = append(lines, t.icon+" "+t.label)
	}
	return strings.Join(lines, "\n")
}

func (d *display) catchUp(ctx context.Context) error {
	for {
		list, err := d.db.ListEventsFiltered(ctx, d.binding.SessionID, d.cursor, 100, store.EventListFilter{})
		if err != nil {
			return storage
		}
		if len(list) == 0 {
			return nil
		}
		for _, e := range list {
			if e.Type == "session.archived" {
				if err := d.db.TelegramCursor(ctx, d.binding.ID, e.Seq, ""); err != nil {
					return storage
				}
				return archived
			}
			if err = d.apply(ctx, e); err != nil {
				return err
			}
			d.cursor = e.Seq
		}
		if err = d.db.TelegramCursor(ctx, d.binding.ID, d.cursor, d.run); err != nil {
			return storage
		}
		if len(list) < 100 {
			return nil
		}
	}
}

func (d *display) apply(ctx context.Context, e store.Event) error {
	var p payload
	if json.Unmarshal(e.Payload, &p) != nil {
		return nil
	}
	key := fmt.Sprintf("event-%d", e.Seq)
	if p.Trigger == "schedule" && (e.Type == "user.message.completed" || e.Type == "session.action.completed") {
		if p.Delivery == store.TelegramDeliveryFull && p.ScheduleBinding != "" && p.ScheduleBinding == d.binding.ID && p.Run != "" {
			d.run, d.draft, d.item = p.Run, "", ""
			d.dirty, d.tools = false, nil
		}
		return nil
	}
	if e.Type == "agent.run.completed" && p.Run != "" && p.Run != d.run {
		return d.scheduledFinal(ctx, p.Run, key, e.Seq)
	}
	if e.Type == "user.message.completed" && p.WebBinding == d.binding.ID && p.Run != "" {
		d.run = p.Run
		d.draft = ""
		d.item = ""
		d.dirty = false
		d.tools = nil
		if p.WebMode == "conversation" && p.Text != "" {
			return d.enqueue(ctx, key, "You · Web\n"+p.Text)
		}
		return nil
	}
	if p.Binding == d.binding.ID {
		switch e.Type {
		case "user.message.completed":
			d.run = p.Run
			d.draft = ""
			d.item = ""
			d.dirty = false
			d.tools = nil
		case "session.action.completed":
			if p.Action == "clear" {
				return d.enqueue(ctx, key, "Context cleared.")
			}
			d.run = p.Run
			d.draft = ""
			d.item = ""
			d.dirty = false
			return d.enqueue(ctx, key, "Compacting context…")
		case "session.action.failed":
			return d.enqueue(ctx, key, "Session command failed. See Threave for details.")
		}
	}
	if d.run == "" || p.Run != d.run {
		return nil
	}
	switch e.Type {
	case "agent.message.completed":
		d.tools = nil
		d.draft = ""
		d.item = ""
		d.dirty = false
		if e.Role == "assistant" {
			return d.enqueue(ctx, key, p.Text)
		}
	case "agent.tool.started", "tool.call.started", "agent.tool.completed", "tool.call.completed", "file.change.started", "file.change.completed":
		d.tool(p, e)
	case "agent.input.requested", "agent.permission.requested":
		if d.runs.ActiveRun(e.SessionID, d.run) {
			return d.enqueue(ctx, key, "Your input is needed. Open this session in Threave to respond.")
		}
	case "agent.compaction.completed":
		return d.enqueue(ctx, key, "Context compacted.")
	case "agent.run.failed", "agent.run.cancelled", "agent.run.completed":
		d.run = ""
		d.item = ""
		d.draft = ""
		d.dirty = false
		if e.Type == "agent.run.completed" && e.Status == store.EventStatusCompleted {
			return d.generatedPhoto(ctx, p.Run, key, e.Seq)
		}
		if e.Type == "agent.run.failed" {
			return d.enqueue(ctx, key, "Turn failed. See Threave for details.")
		}
		if e.Type == "agent.run.cancelled" {
			return d.enqueue(ctx, key, "Turn cancelled.")
		}
	}
	return nil
}

func (d *display) generatedPhoto(ctx context.Context, run, key string, seq int64) error {
	data, err := d.db.GeneratedPhoto(ctx, d.binding.SessionID, run, seq)
	if err != nil {
		return storage
	}
	if len(data) == 0 {
		return nil
	}
	if channels.ValidatePhoto(data) != nil {
		return d.enqueue(ctx, key+"-photo", "The generated image exceeds Telegram’s photo limits or is unsupported. Open it in Threave.")
	}
	_, err = d.enqueuePhoto(ctx, key+"-photo", "", data)
	return err
}
