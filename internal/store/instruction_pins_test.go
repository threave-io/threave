package store

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"path/filepath"
	"reflect"
	"testing"
)

func TestInstructionPinsPersistInPinOrder(t *testing.T) {
	ctx := context.Background()
	path := filepath.Join(t.TempDir(), "pins.db")
	database, err := Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()

	session := createTestSession(t, ctx, database)
	first := appendInstructionPinTarget(t, ctx, database, session.ID, `{"text":" Keep the format.\n"}`)
	second := appendInstructionPinTarget(t, ctx, database, session.ID, `{"text":"Use UTF-8.","attachments":[{"name":"example"}]}`)
	appendChange := func(eventType string, messageSeq int64, wantErr error) Event {
		t.Helper()
		event, err := database.AppendEvent(ctx, instructionPinTestParams(session.ID, eventType, messageSeq))
		if !errors.Is(err, wantErr) {
			t.Fatalf("%s for message %d: got %v, want %v", eventType, messageSeq, err, wantErr)
		}
		return event
	}
	assertPins := func(want []InstructionPin) {
		t.Helper()
		pins, err := database.ListInstructionPins(ctx, session.ID)
		if err != nil || !reflect.DeepEqual(pins, want) {
			t.Fatalf("list instruction pins = %#v, %v, want %#v", pins, err, want)
		}
	}

	pinSecond := appendChange(EventTypeInstructionPinned, second.Seq, nil)
	pinFirst := appendChange(EventTypeInstructionPinned, first.Seq, nil)
	appendChange(EventTypeInstructionPinned, second.Seq, ErrInstructionPinUnchanged)
	firstPin := InstructionPin{MessageSeq: first.Seq, Text: " Keep the format.\n", PinSeq: pinFirst.Seq}
	secondPin := InstructionPin{MessageSeq: second.Seq, Text: "Use UTF-8.", PinSeq: pinSecond.Seq}
	assertPins([]InstructionPin{secondPin, firstPin})

	unpinSecond := appendChange(EventTypeInstructionUnpinned, second.Seq, nil)
	appendChange(EventTypeInstructionUnpinned, second.Seq, ErrInstructionPinUnchanged)
	assertPins([]InstructionPin{firstPin})
	repinSecond := appendChange(EventTypeInstructionPinned, second.Seq, nil)
	secondPin.PinSeq = repinSecond.Seq

	events, err := database.ListEvents(ctx, session.ID, second.Seq, 10)
	if err != nil {
		t.Fatal(err)
	}
	var replaySeqs []int64
	for _, event := range events {
		replaySeqs = append(replaySeqs, event.Seq)
	}
	if want := []int64{pinSecond.Seq, pinFirst.Seq, unpinSecond.Seq, repinSecond.Seq}; !reflect.DeepEqual(replaySeqs, want) {
		t.Fatalf("replayed sequences = %v, want %v", replaySeqs, want)
	}

	if err := database.Close(); err != nil {
		t.Fatal(err)
	}
	database, err = Open(ctx, path)
	if err != nil {
		t.Fatal(err)
	}
	defer database.Close()
	assertPins([]InstructionPin{firstPin, secondPin})
}

func TestInstructionPinRejectsIneligibleMessages(t *testing.T) {
	ctx := context.Background()
	database := newTestStore(t, ctx)
	session := createTestSession(t, ctx, database)
	other := createTestSession(t, ctx, database)
	agent := appendTestEvent(t, ctx, database, session.ID, `{"text":"Agent reply"}`)
	attachment := appendInstructionPinTarget(t, ctx, database, session.ID, `{"attachments":[{"name":"example"}]}`)
	blank := appendInstructionPinTarget(t, ctx, database, session.ID, `{"text":"\n \u00a0"}`)
	nonString := appendInstructionPinTarget(t, ctx, database, session.ID, `{"text":["hello"]}`)
	foreign, err := database.AppendEvent(ctx, AppendEventParams{
		SessionID: other.ID, Seq: 99, Type: "user.message.completed", Role: "user",
		Status: EventStatusCompleted, Payload: json.RawMessage(`{"text":"Another session"}`),
	})
	if err != nil {
		t.Fatal(err)
	}

	tests := []struct {
		name string
		seq  int64
		want error
	}{
		{"agent", agent.Seq, ErrInvalidArgument},
		{"attachment only", attachment.Seq, ErrInvalidArgument},
		{"blank text", blank.Seq, ErrInvalidArgument},
		{"non-string text", nonString.Seq, ErrInvalidArgument},
		{"other session", foreign.Seq, ErrNotFound},
		{"missing event", 100, ErrNotFound},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, err := database.AppendEvent(ctx, instructionPinTestParams(session.ID, EventTypeInstructionPinned, test.seq))
			if !errors.Is(err, test.want) {
				t.Fatalf("append instruction pin error = %v, want %v", err, test.want)
			}
		})
	}

	events, err := database.ListEvents(ctx, session.ID, nonString.Seq, 10)
	if err != nil || len(events) != 0 {
		t.Fatalf("replayed rejected instruction pin changes = %#v, %v", events, err)
	}
	pins, err := database.ListInstructionPins(ctx, session.ID)
	if err != nil || len(pins) != 0 {
		t.Fatalf("projected rejected instruction pin changes = %#v, %v", pins, err)
	}
}

func TestInstructionPinArchiveAndRollback(t *testing.T) {
	ctx := context.Background()
	database := newTestStore(t, ctx)
	session := createTestSession(t, ctx, database)
	message := appendInstructionPinTarget(t, ctx, database, session.ID, `{"text":"Keep this"}`)
	pin := instructionPinTestParams(session.ID, EventTypeInstructionPinned, message.Seq)
	for _, payload := range []string{`{}`, `{"message_seq":"1"}`, `{"message_seq":1.5}`, `{"message_seq":0}`, `[]`} {
		params := pin
		params.Payload = json.RawMessage(payload)
		if _, err := database.AppendEvent(ctx, params); !errors.Is(err, ErrInvalidArgument) {
			t.Fatalf("append instruction pin with payload %q error = %v, want %v", payload, err, ErrInvalidArgument)
		}
	}

	if _, err := database.UpdateSessionStatus(ctx, UpdateSessionStatusParams{ID: session.ID, Status: SessionStatusRunning}); err != nil {
		t.Fatal(err)
	}
	badAction := pin
	badAction.SessionAction = &SessionActionMutation{Clear: true}
	if _, err := database.AppendEvent(ctx, badAction); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("append combined instruction pin and invalid action error = %v, want %v", err, ErrInvalidArgument)
	}
	event, err := database.AppendEvent(ctx, pin)
	if err != nil {
		t.Fatalf("pin after rollback: %v", err)
	}
	events, err := database.ListEvents(ctx, session.ID, message.Seq, 10)
	if err != nil || len(events) != 1 || events[0].Seq != event.Seq {
		t.Fatalf("replayed pin events = %#v, %v, want pin sequence %d", events, err, event.Seq)
	}

	if _, err := database.ArchiveSession(ctx, ArchiveSessionParams{ID: session.ID}); err != nil {
		t.Fatal(err)
	}
	unpin := instructionPinTestParams(session.ID, EventTypeInstructionUnpinned, message.Seq)
	if _, err := database.AppendEvent(ctx, unpin); !errors.Is(err, ErrInvalidArgument) {
		t.Fatalf("unpin in archived session error = %v, want %v", err, ErrInvalidArgument)
	}
	pins, err := database.ListInstructionPins(ctx, session.ID)
	if err != nil || len(pins) != 1 || pins[0].PinSeq != event.Seq {
		t.Fatalf("pins after rejected unpin = %#v, %v, want pin sequence %d", pins, err, event.Seq)
	}
}

func appendInstructionPinTarget(t *testing.T, ctx context.Context, database *Store, sessionID string, payload string) Event {
	t.Helper()
	event, err := database.AppendEvent(ctx, AppendEventParams{
		SessionID: sessionID, Type: "user.message.completed", Role: "user",
		Status: EventStatusCompleted, Payload: json.RawMessage(payload),
	})
	if err != nil {
		t.Fatal(err)
	}
	return event
}

func instructionPinTestParams(sessionID, eventType string, messageSeq int64) AppendEventParams {
	return AppendEventParams{
		SessionID: sessionID, Type: eventType, Role: "system", Status: EventStatusCompleted,
		Payload: json.RawMessage(fmt.Sprintf(`{"message_seq":%d}`, messageSeq)),
	}
}
