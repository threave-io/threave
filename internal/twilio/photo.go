package twilio

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"

	"github.com/threave-io/threave/internal/store"
)

// Conversations drops the body of a media message for SMS participants.
// Post one MMS separately, checking the audience again after the upload.
func (c conversationsClient) sendPhoto(ctx context.Context, cfg Config, w store.TwilioWork, photo []byte) (string, error) {
	if len(photo) == 0 || !validSID(cfg.ServiceSID, "IS") {
		return "", ErrRejected
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.mediaOrigin+"/v1/Services/"+cfg.ServiceSID+"/Media", bytes.NewReader(photo))
	if err != nil {
		return "", ErrRejected
	}
	req.SetBasicAuth(cfg.AccountSID, cfg.AuthToken)
	req.Header.Set("Content-Type", http.DetectContentType(photo))
	req.Header.Set("Content-Size", strconv.Itoa(len(photo)))
	resp, err := c.http.Do(req)
	if err != nil {
		return "", ErrRejected
	}
	defer resp.Body.Close()
	if resp.StatusCode != 201 && resp.StatusCode != 200 {
		return "", ErrRejected
	}
	data, err := readBounded(resp.Body, maxRESTBodyBytes)
	var media struct {
		SID     string `json:"sid"`
		Account string `json:"account_sid"`
		Service string `json:"service_sid"`
	}
	if err != nil || json.Unmarshal(data, &media) != nil || !validSID(media.SID, "ME") || media.Account != cfg.AccountSID || media.Service != cfg.ServiceSID {
		return "", ErrRejected
	}
	author := outboundAuthor
	if w.ParticipantSID != "" {
		audience, err := c.group(ctx, cfg, w.ConversationSID, w.GroupSender, w.ParticipantSID)
		if err != nil || w.GroupKey == "" || audience.key != w.GroupKey {
			return "", ErrRejected
		}
		author = cfg.GroupAddress
	} else if c.checkDirect(ctx, cfg, w.ConversationSID) != nil {
		return "", ErrRejected
	}
	return c.post(ctx, cfg, w.ConversationSID, url.Values{"Author": {author}, "MediaSid": {media.SID}})
}
