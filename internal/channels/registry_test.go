package channels

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/threave-io/threave/internal/store"
)

type testAdapter struct {
	kind     string
	dispatch func(store.QueuedMessage) error
	startErr error
}

func (a *testAdapter) Kind() string { return a.kind }

func (a *testAdapter) SetDispatch(dispatch func(store.QueuedMessage) error) {
	a.dispatch = dispatch
}

func (a *testAdapter) Start() error {
	if a.dispatch == nil {
		return errors.New("dispatch missing at startup")
	}
	if err := a.dispatch(store.QueuedMessage{SourceKind: a.kind}); err != nil {
		return err
	}
	return a.startErr
}

func (a *testAdapter) ManageChannel(context.Context, string, string, string) (any, error) {
	return nil, nil
}

func TestRegistryStartsAllAdaptersWithSharedDispatch(t *testing.T) {
	startErr := errors.New("startup failure")
	first := &testAdapter{kind: "alpha", startErr: startErr}
	second := &testAdapter{kind: "beta"}
	if _, err := NewRegistry(first, first); err == nil {
		t.Fatal("duplicate kind allowed")
	}
	registry, err := NewRegistry(second, first)
	if err != nil {
		t.Fatal(err)
	}
	var dispatched []string
	registry.SetDispatch(func(q store.QueuedMessage) error {
		dispatched = append(dispatched, q.SourceKind)
		return nil
	})
	if err := registry.Start(); !errors.Is(err, startErr) {
		t.Fatalf("startup error = %v", err)
	}
	if !slices.Equal(dispatched, registry.Kinds()) {
		t.Fatalf("providers = %v, dispatched = %v", registry.Kinds(), dispatched)
	}
}
