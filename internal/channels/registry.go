// Package channels defines the boundary between external messaging providers and session dispatch.
package channels

import (
	"context"
	"errors"
	"fmt"
	"slices"

	"github.com/threave-io/threave/internal/store"
)

type Adapter interface {
	Kind() string
	Start() error
	// SetDispatch connects the adapter to session orchestration before Start.
	// Adapters persist queue entries before dispatching them.
	SetDispatch(func(store.QueuedMessage) error)
	// An empty action reads connection status.
	ManageChannel(ctx context.Context, sessionID, action, name string) (any, error)
}

// RunSender is an optional capability for deliberate sends from a session or run.
type RunSender interface {
	SendForRun(ctx context.Context, sessionID, runID, text, key string) error
}

type Registry struct {
	adapters map[string]Adapter
	kinds    []string
}

func NewRegistry(adapters ...Adapter) (*Registry, error) {
	r := &Registry{adapters: make(map[string]Adapter, len(adapters))}
	for _, adapter := range adapters {
		if adapter == nil {
			return nil, errors.New("channel adapter is required")
		}
		kind := adapter.Kind()
		if kind == "" {
			return nil, errors.New("channel adapter kind is required")
		}
		if _, exists := r.adapters[kind]; exists {
			return nil, fmt.Errorf("duplicate channel adapter kind %q", kind)
		}
		r.adapters[kind] = adapter
		r.kinds = append(r.kinds, kind)
	}
	slices.Sort(r.kinds)
	return r, nil
}

func (r *Registry) Kinds() []string {
	return append([]string{}, r.kinds...)
}

func (r *Registry) Get(kind string) (Adapter, bool) {
	adapter, ok := r.adapters[kind]
	return adapter, ok
}

func (r *Registry) SetDispatch(dispatch func(store.QueuedMessage) error) {
	for _, kind := range r.kinds {
		r.adapters[kind].SetDispatch(dispatch)
	}
}

// Start attempts every registered adapter so an unavailable provider does not block the others.
func (r *Registry) Start() error {
	var startupErrors []error
	for _, kind := range r.kinds {
		if err := r.adapters[kind].Start(); err != nil {
			startupErrors = append(startupErrors, fmt.Errorf("%s: %w", kind, err))
		}
	}
	return errors.Join(startupErrors...)
}

// PhotoSender extends explicit sends with an optional uploaded photo.
type PhotoSender interface {
	SendPhotoForRun(ctx context.Context, sessionID, runID, text, key string, photo []byte) error
}
