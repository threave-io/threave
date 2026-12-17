package store

import (
	"context"
	"database/sql"
	"errors"
)

func (s *Store) WebhookToken(ctx context.Context, sessionID string) (string, error) {
	var token string
	err := s.db.QueryRowContext(ctx, "SELECT token FROM webhook_bindings WHERE session_id=?", sessionID).Scan(&token)
	if errors.Is(err, sql.ErrNoRows) {
		return "", nil
	}
	return token, err
}

func (s *Store) ConnectWebhook(ctx context.Context, sessionID, token string) error {
	_, err := s.db.ExecContext(ctx, "INSERT INTO webhook_bindings(session_id,token) VALUES (?,?) ON CONFLICT(session_id) DO NOTHING", sessionID, token)
	return err
}

func (s *Store) DisconnectWebhook(ctx context.Context, sessionID string) error {
	_, err := s.db.ExecContext(ctx, "DELETE FROM webhook_bindings WHERE session_id=?", sessionID)
	return err
}
