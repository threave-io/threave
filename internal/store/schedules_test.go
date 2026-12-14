package store

import (
	"context"
	"encoding/json"
	"testing"
	"time"
)

func TestScheduleTelegramDeliveryMigrationDefaults(t *testing.T) {
	ctx := context.Background()
	database := newTestStore(t, ctx)
	session := createTestSession(t, ctx, database)
	schedule, err := database.CreateSchedule(ctx, CreateScheduleParams{
		SessionID: session.ID, Name: "Scheduled", Prompt: "Inspect", Timezone: "UTC",
		Cadence: json.RawMessage(`{"kind":"daily","time":"09:00"}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	occurrence, err := database.MaterializeScheduleOccurrence(ctx, MaterializeScheduleOccurrenceParams{
		ScheduleID: schedule.ID, SessionID: session.ID, Trigger: "manual", ScheduledFor: time.Now(),
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := database.MarkScheduleOccurrenceRunning(ctx, occurrence.ID, "legacy-run"); err != nil {
		t.Fatal(err)
	}
	// Restore the schema immediately before migration 034 while retaining its data.
	for _, query := range []string{
		"DROP INDEX idx_events_schedule_run",
		"DROP INDEX idx_schedule_occurrences_run",
		"ALTER TABLE schedule_occurrences DROP COLUMN telegram_schedule_binding",
		"ALTER TABLE schedule_occurrences DROP COLUMN telegram_delivery",
		"ALTER TABLE session_schedules DROP COLUMN telegram_delivery",
		"DELETE FROM schema_migrations WHERE version = 34",
	} {
		if _, err := database.db.ExecContext(ctx, query); err != nil {
			t.Fatal(err)
		}
	}
	if err := database.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	got, err := database.GetSchedule(ctx, session.ID, schedule.ID)
	if err != nil || got.TelegramDelivery != TelegramDeliveryExplicit {
		t.Fatalf("migrated schedule = %#v, err=%v", got, err)
	}
	mode, binding, err := database.TelegramRunDelivery(ctx, session.ID, "legacy-run")
	if err != nil || mode != TelegramDeliveryExplicit || binding != "" {
		t.Fatalf("legacy delivery = (%q, %q, %v)", mode, binding, err)
	}
}
