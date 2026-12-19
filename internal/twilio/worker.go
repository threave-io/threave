package twilio

import (
	"context"
	"errors"
	"log"
	"strings"
	"time"

	"github.com/threave-io/threave/internal/channels"
	"github.com/threave-io/threave/internal/store"
)

const (
	twilioPollInterval   = time.Second
	twilioRequestTimeout = 20 * time.Second
	twilioReplyUnits     = 1600
)

func (s *Service) runWorker(ctx context.Context) {
	ticker := time.NewTicker(twilioPollInterval)
	defer ticker.Stop()
	s.notify()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		case <-s.wake:
		}
		if err := s.processWork(ctx); err != nil && ctx.Err() == nil {
			log.Printf("Twilio worker could not process durable work: %v", err)
		}
	}
}

func (s *Service) processWork(ctx context.Context) error {
	inbound, err := s.db.TwilioInboundWork(ctx)
	if err != nil {
		return err
	}
	var workErr error
	for _, item := range inbound {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		workErr = errors.Join(workErr, s.processInbound(ctx, item))
	}
	outbound, err := s.db.TwilioOutboundWork(ctx)
	if err != nil {
		return errors.Join(workErr, err)
	}
	for _, item := range outbound {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		workErr = errors.Join(workErr, s.processOutbound(ctx, item))
	}
	return workErr
}

func (s *Service) processInbound(ctx context.Context, work store.TwilioWork) error {
	switch work.QueueStatus {
	case "sent":
		reply, err := s.db.TwilioFinalReply(ctx, work)
		if err != nil {
			return err
		}
		if !reply.OK {
			return s.db.FinishTwilioInbound(ctx, work.ID, "failed", "", "The SMS-triggered run did not complete successfully.")
		}
		if len(reply.Photo) > 0 {
			reply.Photo, err = channels.MMSPhoto(reply.Photo)
			if err != nil {
				reply.Text = "Image unavailable. Open the session in Threave. " + reply.Text
			}
		}
		return s.db.FinishTwilioMessage(ctx, work.ID, "done", smsReply(reply.Text), "", reply.Photo)
	case "removed":
		return s.db.FinishTwilioInbound(ctx, work.ID, "discarded", "", "")
	case "sending":
		return nil
	}

	s.dispatchMu.RLock()
	dispatch := s.dispatch
	s.dispatchMu.RUnlock()
	if dispatch == nil {
		return nil
	}
	cfg, err := s.boundConfig(work.Name, work.Identity)
	if err != nil {
		// Keep durable work held until the binding's original config is restored.
		return nil
	}
	checkCtx, cancel := context.WithTimeout(ctx, twilioRequestTimeout)
	title := cfg.AllowedConversations[work.ConversationSID]
	var audience groupAudience
	if work.ParticipantSID != "" {
		audience, err = twilioConversations.group(checkCtx, cfg, work.ConversationSID, work.GroupSender, work.ParticipantSID)
		title = audience.title
		if err == nil && work.QueueID != "" && work.GroupKey != audience.key {
			err = errors.New("group changed before dispatch")
		}
	} else {
		err = s.direct(cfg, checkCtx, work.ConversationSID)
	}
	cancel()
	if errors.Is(err, errNotGroup) {
		return s.db.FinishTwilioInbound(ctx, work.ID, "discarded", "", "")
	}
	if err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		return s.db.FinishTwilioInbound(ctx, work.ID, "failed", "", "Could not verify Twilio SMS participants.")
	}
	if current, err := s.boundConfig(work.Name, work.Identity); err != nil || current.GroupAddress != cfg.GroupAddress {
		return nil
	}

	var q store.QueuedMessage
	if work.QueueID == "" {
		q, err = s.db.QueueTwilioInbound(ctx, work.ID, work.Identity, title, audience.key, s.maxDepth)
	} else {
		q, err = s.db.TwilioQueuedMessage(ctx, work.ChildID, work.QueueID)
	}
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if errors.Is(err, store.ErrInvalidArgument) {
		return s.db.FinishTwilioInbound(ctx, work.ID, "failed", "", "The Twilio child session could not be created.")
	}
	if err != nil {
		return err
	}
	if q.Status != store.QueuedMessageStatusPending {
		return nil
	}
	if err := dispatch(q); err != nil {
		return s.db.FinishTwilioInbound(ctx, work.ID, "failed", "", "Threave could not start the SMS-triggered run.")
	}
	return nil
}

func (s *Service) processOutbound(ctx context.Context, work store.TwilioWork) error {
	cfg, err := s.boundConfig(work.Name, work.Identity)
	if err != nil {
		return nil
	}
	reply, err := s.db.ClaimTwilioReply(ctx, work.ID, work.Identity)
	if errors.Is(err, store.ErrNotFound) {
		return nil
	}
	if err != nil {
		return err
	}

	// A receipt still needs to be persisted if shutdown interrupted the request.
	// If the process exits first, startup recovery marks the claim uncertain.
	sendCtx, cancel := context.WithTimeout(ctx, twilioRequestTimeout)
	body := reply.Text
	var messageSID string
	if body != "" {
		if work.ParticipantSID != "" {
			messageSID, err = twilioConversations.sendGroup(sendCtx, cfg, work.ConversationSID, work.GroupSender, work.ParticipantSID, work.GroupKey, body)
		} else {
			messageSID, err = s.send(cfg, sendCtx, work.ConversationSID, body)
		}
	}
	cancel()
	if err == nil && len(reply.Photo) > 0 && (body == "" || messageSID != "") {
		mediaCtx, stop := context.WithTimeout(ctx, 3*twilioRequestTimeout)
		messageSID, err = twilioConversations.sendPhoto(mediaCtx, cfg, work, reply.Photo)
		stop()
	}
	state, reason := "sent", ""
	switch {
	case errors.Is(err, ErrRejected):
		state, reason = "failed", "Twilio rejected the reply."
	case err != nil || messageSID == "":
		state, reason = "uncertain", "Twilio did not confirm acceptance. Check the conversation before sending again."
	}
	if len(reply.Photo) > 0 && state != "sent" {
		reason = "Image delivery incomplete. Check the conversation before resending."
	}
	recordCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	return s.db.FinishTwilioReply(recordCtx, work.ID, state, messageSID, reason)
}

func smsReply(text string) string {
	text = strings.TrimSpace(text)
	units, suffixIndex := 0, 0
	for i, r := range text {
		if units < twilioReplyUnits {
			suffixIndex = i
		}
		units++
		if r > 0xffff {
			units++
		}
		if units > twilioReplyUnits {
			return text[:suffixIndex] + "…"
		}
	}
	return text
}
