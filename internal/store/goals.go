package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
)

const (
	EventTypeGoalCreated   = "session.goal.created"
	EventTypeGoalUpdated   = "session.goal.updated"
	EventTypeGoalStarted   = "session.goal.started"
	EventTypeGoalPaused    = "session.goal.paused"
	EventTypeGoalResumed   = "session.goal.resumed"
	EventTypeGoalBlocked   = "session.goal.blocked"
	EventTypeGoalCompleted = "session.goal.completed"
	EventTypeGoalCleared   = "session.goal.cleared"

	GoalStatusSaved     = "saved"
	GoalStatusActive    = "active"
	GoalStatusPaused    = "paused"
	GoalStatusBlocked   = "blocked"
	GoalStatusCompleted = "completed"
)

var ErrGoalConflict = errors.New("store: goal conflict")

type Goal struct {
	SessionID     string     `json:"session_id"`
	Objective     string     `json:"objective"`
	Status        string     `json:"status"`
	Revision      int64      `json:"revision"`
	CreatedAt     time.Time  `json:"created_at"`
	UpdatedAt     time.Time  `json:"updated_at"`
	LastEventSeq  int64      `json:"last_event_seq"`
	BlockedReason string     `json:"blocked_reason,omitempty"`
	CompletedAt   *time.Time `json:"completed_at,omitempty"`
}

const goalColumns = `session_id, objective, status, revision, created_at, updated_at, blocked_reason, completed_at`

func (s *Store) GetGoal(ctx context.Context, sessionID string) (Goal, error) {
	goal, err := scanGoal(s.db.QueryRowContext(ctx, `SELECT `+goalColumns+` FROM session_goals WHERE session_id = ?`, sessionID))
	if errors.Is(err, sql.ErrNoRows) {
		return Goal{}, ErrNotFound
	}
	if err != nil {
		return Goal{}, fmt.Errorf("get goal: %w", err)
	}
	return goal, nil
}

func (s *Store) ActiveGoals(ctx context.Context) ([]Goal, error) {
	rows, err := s.db.QueryContext(ctx, `SELECT `+goalColumns+` FROM session_goals WHERE status = 'active' ORDER BY session_id`)
	if err != nil {
		return nil, fmt.Errorf("list active goals: %w", err)
	}
	defer rows.Close()

	goals := make([]Goal, 0)
	for rows.Next() {
		goal, err := scanGoal(rows)
		if err != nil {
			return nil, fmt.Errorf("scan active goal: %w", err)
		}
		goals = append(goals, goal)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read active goals: %w", err)
	}
	return goals, nil
}

func scanGoal(row rowScanner) (Goal, error) {
	var goal Goal
	var createdAt, updatedAt string
	var completedAt sql.NullString
	if err := row.Scan(&goal.SessionID, &goal.Objective, &goal.Status, &goal.Revision, &createdAt, &updatedAt, &goal.BlockedReason, &completedAt); err != nil {
		return Goal{}, err
	}
	goal.LastEventSeq = goal.Revision
	var err error
	if goal.CreatedAt, err = parseTime(createdAt); err != nil {
		return Goal{}, fmt.Errorf("parse goal creation time: %w", err)
	}
	if goal.UpdatedAt, err = parseTime(updatedAt); err != nil {
		return Goal{}, fmt.Errorf("parse goal update time: %w", err)
	}
	if completedAt.Valid {
		completed, err := parseTime(completedAt.String)
		if err != nil {
			return Goal{}, fmt.Errorf("parse goal completion time: %w", err)
		}
		goal.CompletedAt = &completed
	}
	return goal, nil
}

type goalChange struct {
	Revision      *int64 `json:"revision"`
	Objective     string `json:"objective,omitempty"`
	BlockedReason string `json:"blocked_reason,omitempty"`
}

func isGoalEvent(eventType string) bool {
	switch eventType {
	case EventTypeGoalCreated, EventTypeGoalUpdated, EventTypeGoalStarted, EventTypeGoalPaused,
		EventTypeGoalResumed, EventTypeGoalBlocked, EventTypeGoalCompleted, EventTypeGoalCleared:
		return true
	default:
		return false
	}
}

func parseGoalChange(params AppendEventParams) (goalChange, error) {
	var change goalChange
	if params.Role != "system" || params.Status != EventStatusCompleted {
		return change, fmt.Errorf("%w: goal changes must be completed system events", ErrInvalidArgument)
	}
	if err := json.Unmarshal(params.Payload, &change); err != nil || change.Revision == nil || *change.Revision < 0 {
		return change, fmt.Errorf("%w: goal revision must be a nonnegative integer", ErrInvalidArgument)
	}
	if (params.Type == EventTypeGoalCreated || params.Type == EventTypeGoalUpdated) && strings.TrimSpace(change.Objective) == "" {
		return change, fmt.Errorf("%w: goal objective is required", ErrInvalidArgument)
	}
	return change, nil
}

func applyGoalChange(ctx context.Context, tx *sql.Tx, event Event, change goalChange) error {
	var archived bool
	if err := tx.QueryRowContext(ctx, `SELECT archived_at IS NOT NULL FROM sessions WHERE id = ?`, event.SessionID).Scan(&archived); err != nil {
		return fmt.Errorf("check goal session: %w", err)
	}
	if archived {
		return fmt.Errorf("%w: archived session cannot change its goal", ErrInvalidArgument)
	}

	var status, objective string
	var revision int64
	err := tx.QueryRowContext(ctx, `SELECT status, objective, revision FROM session_goals WHERE session_id = ?`, event.SessionID).
		Scan(&status, &objective, &revision)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return fmt.Errorf("read goal for change: %w", err)
	}
	if *change.Revision != revision || event.Seq <= revision {
		return fmt.Errorf("%w: goal revision changed", ErrGoalConflict)
	}
	nextStatus, allowed := goalTransition(event.Type, status)
	if !allowed {
		return fmt.Errorf("%w: cannot apply %s to goal with status %q", ErrGoalConflict, event.Type, status)
	}

	now := formatTime(event.CreatedAt)
	switch event.Type {
	case EventTypeGoalCreated:
		// A previously reserved sequence can arrive after a newer goal was cleared.
		var latestClear int64
		if err := tx.QueryRowContext(ctx, `SELECT COALESCE(MAX(seq), 0) FROM events
			WHERE session_id = ? AND type = 'session.goal.cleared'`, event.SessionID).Scan(&latestClear); err != nil {
			return fmt.Errorf("read last goal clear: %w", err)
		}
		if event.Seq <= latestClear {
			return fmt.Errorf("%w: goal event precedes last clear", ErrGoalConflict)
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO session_goals (session_id, objective, status, revision, created_at, updated_at)
			VALUES (?, ?, ?, ?, ?, ?)`, event.SessionID, change.Objective, nextStatus, event.Seq, now, now)
	case EventTypeGoalCleared:
		_, err = tx.ExecContext(ctx, `DELETE FROM session_goals WHERE session_id = ?`, event.SessionID)
	default:
		var completedAt any
		var blockedReason string
		switch nextStatus {
		case GoalStatusSaved:
			objective = change.Objective
		case GoalStatusCompleted:
			completedAt = now
		case GoalStatusBlocked:
			blockedReason = change.BlockedReason
		}
		_, err = tx.ExecContext(ctx, `UPDATE session_goals
			SET objective = ?, status = ?, revision = ?, updated_at = ?, completed_at = ?, blocked_reason = ?
			WHERE session_id = ?`, objective, nextStatus, event.Seq, now, completedAt, blockedReason, event.SessionID)
	}
	if err != nil {
		return fmt.Errorf("project goal change: %w", err)
	}
	return nil
}

func goalTransition(eventType, status string) (nextStatus string, allowed bool) {
	switch eventType {
	case EventTypeGoalCreated:
		return GoalStatusSaved, status == ""
	case EventTypeGoalUpdated:
		return GoalStatusSaved, status != ""
	case EventTypeGoalStarted:
		return GoalStatusActive, status == GoalStatusSaved || status == GoalStatusCompleted
	case EventTypeGoalPaused:
		return GoalStatusPaused, status == GoalStatusActive
	case EventTypeGoalResumed:
		return GoalStatusActive, status == GoalStatusPaused || status == GoalStatusBlocked
	case EventTypeGoalBlocked:
		return GoalStatusBlocked, status == GoalStatusActive
	case EventTypeGoalCompleted:
		return GoalStatusCompleted, status == GoalStatusActive
	case EventTypeGoalCleared:
		return "", status != ""
	default:
		return "", false
	}
}
