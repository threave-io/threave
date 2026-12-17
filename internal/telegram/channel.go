package telegram

import (
	"context"

	"github.com/threave-io/threave/internal/channels"
	"github.com/threave-io/threave/internal/store"
)

const Kind = "telegram"

var _ channels.Adapter = (*Service)(nil)
var _ channels.RunSender = (*Service)(nil)

func (s *Service) Kind() string { return Kind }

func (s *Service) SetDispatch(dispatch func(store.QueuedMessage) error) {
	s.Dispatch = dispatch
}

func (s *Service) ManageChannel(ctx context.Context, sessionID, action, name string) (any, error) {
	return s.Manage(ctx, sessionID, action, name)
}
