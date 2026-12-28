package store

import (
	"context"
	"path/filepath"
	"strings"
	"testing"
)

func TestSessionOutcomeUsesTwoCoveringIndexSeeks(t *testing.T) {
	ctx := context.Background()
	db := newTestStore(t, ctx)
	rows, err := db.db.QueryContext(ctx, "EXPLAIN QUERY PLAN SELECT "+sessionLastOutcomeSeqSQL+" FROM sessions WHERE id = ?", "sess_example")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	seeks := 0
	for rows.Next() {
		var id, parent, unused int
		var detail string
		if err := rows.Scan(&id, &parent, &unused, &detail); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(detail, "SEARCH events USING COVERING INDEX idx_events_type_session_seq (type=? AND session_id=?)") {
			seeks++
		} else if strings.Contains(detail, "events") || strings.Contains(detail, "TEMP B-TREE") {
			t.Errorf("unexpected outcome query plan: %s", detail)
		}
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	if seeks != 2 {
		t.Fatalf("want two indexed event seeks, got %d", seeks)
	}
}

func BenchmarkSessionOutcomeList(b *testing.B) {
	ctx := context.Background()
	db, err := Open(ctx, filepath.Join(b.TempDir(), "outcomes.db"))
	if err != nil {
		b.Fatal(err)
	}
	defer db.Close()
	// One hundred sessions with 5,000 events each. Some never produce an
	// outcome, and a late metadata tail follows the most recent result.
	_, err = db.db.ExecContext(ctx, `
		WITH RECURSIVE ids(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM ids WHERE n < 100)
		INSERT INTO sessions(id, title, agent_type, status, created_at, updated_at, next_event_seq, durable_event_count, last_durable_event_seq)
		SELECT 'bench_' || n, 'Outcome benchmark', 'fake', 'idle',
		       '2026-06-12T16:00:00Z', '2026-06-12T16:00:00Z', 5001, 5000, 5000 FROM ids;
		WITH RECURSIVE seqs(seq) AS (VALUES(1) UNION ALL SELECT seq+1 FROM seqs WHERE seq < 5000)
		INSERT INTO events(id, session_id, seq, type, status, payload_json, created_at)
		SELECT id || '_' || seq, id, seq, CASE
			WHEN id < 'bench_30' OR seq % 200 != 0 OR seq > 4000 THEN 'session.pin.updated'
			WHEN seq % 600 = 0 THEN 'agent.run.failed'
			ELSE 'agent.run.completed' END,
			'completed', '{}', '2026-06-12T16:00:00Z'
		FROM sessions CROSS JOIN seqs;
		ANALYZE;`)
	if err != nil {
		b.Fatal(err)
	}
	b.ResetTimer()
	for range b.N {
		sessions, err := db.ListSessions(ctx, ListSessionsParams{Limit: 100})
		if err != nil || len(sessions) != 100 {
			b.Fatalf("list sessions: %d sessions, %v", len(sessions), err)
		}
		for _, session := range sessions {
			var want int64
			if session.ID >= "bench_30" {
				want = 4000
			}
			if session.LastOutcomeSeq == nil || *session.LastOutcomeSeq != want {
				b.Fatalf("missing outcome %d for %s", want, session.ID)
			}
		}
	}
}
