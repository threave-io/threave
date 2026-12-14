package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
)

type TelegramBinding struct {
	Mode           string
	ID             string
	SessionID      string
	BotID          int64
	Config         json.RawMessage
	Offset, Cursor int64
	RunID          string
	Uncertain      int
}

func (s *Store) TelegramBindings(ctx context.Context, session string) ([]TelegramBinding, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT binding_id,session_id,bot_id,config,next_update,cursor,run_id,
 COALESCE((SELECT mode FROM telegram_mirroring m WHERE m.binding_id=b.binding_id),'off'),
 (SELECT count(*) FROM telegram_deliveries d WHERE d.binding_id=b.binding_id AND message_id IS NULL)
 FROM telegram_bindings b WHERE ?='' OR session_id=?`, session, session)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var list []TelegramBinding
	for rows.Next() {
		var b TelegramBinding
		var config string
		if err := rows.Scan(&b.ID, &b.SessionID, &b.BotID, &config, &b.Offset, &b.Cursor, &b.RunID, &b.Mode, &b.Uncertain); err != nil {
			return nil, err
		}
		b.Config = json.RawMessage(config)
		list = append(list, b)
	}
	return list, rows.Err()
}

func (s *Store) CreateTelegramBinding(ctx context.Context, b TelegramBinding) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO telegram_bindings(binding_id,session_id,bot_id,config,cursor)
 VALUES(?,?,?,?,(SELECT COALESCE(MAX(seq),0) FROM events WHERE session_id=?))`, b.ID, b.SessionID, b.BotID, string(b.Config), b.SessionID)
	return err
}

func (s *Store) SetTelegramConfig(ctx context.Context, id string, config []byte) error {
	_, err := s.db.ExecContext(ctx, "UPDATE telegram_bindings SET config=? WHERE binding_id=?", string(config), id)
	return err
}

func (s *Store) DeleteTelegramBinding(ctx context.Context, id string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if _, err = tx.ExecContext(ctx, `UPDATE queued_messages SET status='removed',updated_at=? WHERE source_kind='telegram' AND source_id=? AND status='pending'`, formatTime(s.now()), id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM telegram_deliveries WHERE binding_id=?", id); err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM telegram_bindings WHERE binding_id=?", id); err != nil {
		return err
	}
	return tx.Commit()
}

func advanceUpdate(ctx context.Context, tx *sql.Tx, id string, update int64) error {
	r, err := tx.ExecContext(ctx, `UPDATE telegram_bindings SET next_update=? WHERE binding_id=? AND next_update<=?`, update+1, id, update)
	if err != nil {
		return err
	}
	if n, _ := r.RowsAffected(); n != 1 {
		return ErrNotFound
	}
	return nil
}

func (s *Store) AdvanceTelegramUpdate(ctx context.Context, id string, update int64) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer rollback(tx)
	if err = advanceUpdate(ctx, tx, id, update); err != nil {
		return err
	}
	return tx.Commit()
}

func (s *Store) TelegramCursor(ctx context.Context, id string, seq int64, run string) error {
	_, err := s.db.ExecContext(ctx, "UPDATE telegram_bindings SET cursor=?,run_id=? WHERE binding_id=?", seq, run, id)
	return err
}

// Reserve before network I/O. An unresolved reservation must never be resent.
func (s *Store) ReserveTelegramSend(ctx context.Context, id, key string) (bool, error) {
	r, err := s.db.ExecContext(ctx, "INSERT OR IGNORE INTO telegram_deliveries(binding_id,delivery_key) VALUES(?,?)", id, key)
	if err != nil {
		return false, err
	}
	n, err := r.RowsAffected()
	return n == 1, err
}
func (s *Store) ConfirmTelegramSend(ctx context.Context, id, key string, message int64) error {
	_, err := s.db.ExecContext(ctx, "UPDATE telegram_deliveries SET message_id=? WHERE binding_id=? AND delivery_key=?", message, id, key)
	return err
}

func (s *Store) TelegramActiveRun(ctx context.Context, id string) (string, error) {
	var run string
	err := s.db.QueryRowContext(ctx, `SELECT json_extract(payload_json,'$.run_id') FROM events e JOIN telegram_bindings b ON b.session_id=e.session_id
 WHERE b.binding_id=? AND e.type IN ('user.message.completed','session.action.completed')
 AND json_extract(payload_json,'$.telegram_binding')=? AND json_extract(payload_json,'$.run_id') IS NOT NULL ORDER BY seq DESC LIMIT 1`, id, id).Scan(&run)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return run, err
}

func (s *Store) SetTelegramMirroring(ctx context.Context, id, mode string) error {
	_, err := s.db.ExecContext(ctx, `INSERT INTO telegram_mirroring(binding_id,mode) VALUES(?,?)
 ON CONFLICT(binding_id) DO UPDATE SET mode=excluded.mode`, id, mode)
	return err
}

// A queued prompt can only reach the connection that was active at submission.
// Settings may narrow delivery while the message waits, never widen it.
func (s *Store) TelegramWebTarget(ctx context.Context, session, queue string) (string, string, error) {
	var id, mode string
	err := s.db.QueryRowContext(ctx, `SELECT b.binding_id,
 CASE WHEN m.mode='replies' OR q.mode='replies' THEN 'replies' ELSE 'conversation' END
 FROM telegram_bindings b JOIN telegram_mirroring m USING(binding_id)
 LEFT JOIN telegram_web_queue q ON q.binding_id=b.binding_id AND q.queue_id=?
 WHERE b.session_id=? AND json_extract(b.config,'$.state')='connected'
 AND m.mode!='off' AND (?='' OR q.queue_id IS NOT NULL)`, queue, session, queue).Scan(&id, &mode)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", nil
	}
	return id, mode, err
}
