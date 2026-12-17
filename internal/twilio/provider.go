package twilio

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"encoding/json"
	"errors"
	"mime"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"unicode/utf8"
)

const (
	maxWebhookBytes = 128 << 10
	maxInboundBytes = 32 << 10
	outboundAuthor  = "Threave"
)

// ErrIgnore denotes an authenticated webhook with no supported inbound message.
var ErrIgnore = errors.New("ignore Twilio event")

type Inbound struct {
	GroupParticipant string
	ConversationSID  string
	MessageSID       string
	Author           string
	Body             string
}

// Validate authenticates a Conversations (classic) form webhook without network I/O.
func (c Config) Validate(r *http.Request) (Inbound, error) {
	webhook, err := parseWebhookURL(c.WebhookURL)
	if err != nil || c.AuthToken == "" || r.Method != http.MethodPost || r.Body == nil ||
		r.URL.EscapedPath() != webhook.EscapedPath() || r.URL.RawQuery != "" || r.URL.ForceQuery {
		return Inbound{}, errors.New("invalid Twilio webhook request")
	}
	mediaType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || mediaType != "application/x-www-form-urlencoded" {
		return Inbound{}, errors.New("invalid Twilio webhook content type")
	}
	data, err := readBounded(r.Body, maxWebhookBytes)
	if err != nil {
		return Inbound{}, errors.New("cannot read Twilio webhook form or it exceeds the size limit")
	}
	form, err := url.ParseQuery(string(data))
	if err != nil {
		return Inbound{}, errors.New("invalid Twilio webhook form")
	}
	for _, values := range form {
		if len(values) != 1 {
			return Inbound{}, errors.New("duplicate Twilio webhook form parameter")
		}
	}
	signatures := r.Header.Values("X-Twilio-Signature")
	if len(signatures) != 1 || !validFormSignature(c.WebhookURL, c.AuthToken, form, signatures[0]) {
		return Inbound{}, errors.New("invalid Twilio webhook signature")
	}
	if form.Get("EventType") != "onMessageAdded" {
		return Inbound{}, ErrIgnore
	}
	if form.Get("AccountSid") != c.AccountSID || form.Get("ChatServiceSid") != c.ServiceSID {
		return Inbound{}, ErrIgnore
	}
	if form.Get("Source") == "SDK" || form.Get("ClientIdentity") != "" {
		return Inbound{}, ErrIgnore
	}
	inbound := Inbound{
		ConversationSID: form.Get("ConversationSid"),
		MessageSID:      form.Get("MessageSid"),
		Author:          form.Get("Author"),
		Body:            form.Get("Body"),
	}
	trusted, allowed := c.AllowedConversations[inbound.ConversationSID]
	if !allowed && c.GroupAddress != "" && inbound.Author != c.GroupAddress {
		inbound.GroupParticipant = form.Get("ParticipantSid")
	} else if !allowed || inbound.Author != trusted {
		return Inbound{}, ErrIgnore
	}
	if inbound.Author == outboundAuthor ||
		!e164Pattern.MatchString(inbound.Author) || !validSID(form.Get("ParticipantSid"), "MB") {
		return Inbound{}, ErrIgnore
	}
	if strings.TrimSpace(inbound.Body) == "" || len(inbound.Body) > maxInboundBytes ||
		!utf8.ValidString(inbound.Body) || hasWebhookMedia(form.Get("Media")) {
		return Inbound{}, ErrIgnore
	}
	if !validSID(inbound.ConversationSID, "CH") || !validSID(inbound.MessageSID, "IM") {
		return Inbound{}, errors.New("invalid Twilio message identifiers")
	}
	return inbound, nil
}

func validFormSignature(publicURL, token string, form url.Values, signature string) bool {
	provided, err := base64.StdEncoding.DecodeString(signature)
	if err != nil {
		return false
	}
	keys := make([]string, 0, len(form))
	for key := range form {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	digest := hmac.New(sha1.New, []byte(token))
	digest.Write([]byte(publicURL))
	for _, key := range keys {
		digest.Write([]byte(key))
		digest.Write([]byte(form.Get(key)))
	}
	return hmac.Equal(digest.Sum(nil), provided)
}

func hasWebhookMedia(raw string) bool {
	if raw == "" {
		return false
	}
	var media []json.RawMessage
	return json.Unmarshal([]byte(raw), &media) != nil || len(media) != 0
}
