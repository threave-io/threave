// Package workspacewatch coalesces live filesystem invalidations for active roots.
package workspacewatch

import (
	"context"
	"sync"
	"time"
)

const (
	scanInterval      = 300 * time.Millisecond
	reconcileInterval = 15 * time.Second
)

// Manager shares one scan loop for all subscribers of a canonical workspace path.
// Its zero value is ready for use.
type Manager struct {
	mu    sync.Mutex
	roots map[string]*watch
}

type watch struct {
	ready       chan struct{}
	cancel      context.CancelFunc
	subscribers map[chan struct{}]struct{}
}

// Subscribe returns a baseline signal, a coalescing change channel, and a release
// function. The caller must release the subscription even if readiness is canceled.
func (m *Manager) Subscribe(root string) (ready, changed <-chan struct{}, release func()) {
	m.mu.Lock()
	defer m.mu.Unlock()

	current := m.roots[root]
	if current == nil {
		if m.roots == nil {
			m.roots = make(map[string]*watch)
		}
		ctx, cancel := context.WithCancel(context.Background())
		current = &watch{
			ready:       make(chan struct{}),
			cancel:      cancel,
			subscribers: make(map[chan struct{}]struct{}),
		}
		m.roots[root] = current
		go m.run(ctx, root, current)
	}

	updates := make(chan struct{}, 1)
	current.subscribers[updates] = struct{}{}
	return current.ready, updates, func() {
		m.mu.Lock()
		defer m.mu.Unlock()
		delete(current.subscribers, updates)
		if len(current.subscribers) == 0 && m.roots[root] == current {
			delete(m.roots, root)
			current.cancel()
		}
	}
}

func (m *Manager) run(ctx context.Context, root string, current *watch) {
	previous := takeSnapshot(ctx, root)
	close(current.ready)
	lastRefresh := time.Now()
	timer := time.NewTimer(scanInterval)
	defer timer.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-timer.C:
		}
		start := time.Now()
		next := takeSnapshot(ctx, root)
		if ctx.Err() != nil {
			return
		}
		// In-place edits beyond the scan limits do not change parent mtimes.
		// Revalidate those workspaces occasionally even without a detected diff.
		if !previous.equal(next) || (time.Since(lastRefresh) >= reconcileInterval && next.partial()) {
			m.mu.Lock()
			for updates := range current.subscribers {
				select {
				case updates <- struct{}{}:
				default:
				}
			}
			m.mu.Unlock()
			lastRefresh = time.Now()
		}
		previous = next
		// Slow filesystems get a rest between scans, not a backlog of ticks.
		timer.Reset(max(scanInterval, 3*time.Since(start)))
	}
}
