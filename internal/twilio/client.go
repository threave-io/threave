package twilio

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
	"unicode/utf16"
	"unicode/utf8"
)

const (
	maxSMSCodeUnits  = 1600
	maxRESTBodyBytes = 128 << 10
)

// ErrRejected means the message was never posted or Twilio definitively rejected it.
var ErrRejected = errors.New("Twilio message rejected")

type conversationsClient struct {
	origin      string
	mediaOrigin string
	http        *http.Client
}

var twilioConversations = conversationsClient{
	origin:      "https://conversations.twilio.com",
	mediaOrigin: "https://mcs.us1.twilio.com",
	http: &http.Client{
		Timeout: 15 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	},
}

func (c Config) CheckDirect(ctx context.Context, conversationSID string) error {
	return twilioConversations.checkDirect(ctx, c, conversationSID)
}

func (c Config) Send(ctx context.Context, conversationSID, text string) (string, error) {
	return twilioConversations.send(ctx, c, conversationSID, text)
}

type participantList struct {
	Participants []struct {
		SID string `json:"sid"`
		restScope
		Identity string `json:"identity"`
		Binding  struct {
			Type             string `json:"type"`
			Address          string `json:"address"`
			ProxyAddress     string `json:"proxy_address"`
			ProjectedAddress string `json:"projected_address"`
		} `json:"messaging_binding"`
	} `json:"participants"`
	Meta struct {
		NextPageURL json.RawMessage `json:"next_page_url"`
	} `json:"meta"`
}

type restScope struct {
	AccountSID      string  `json:"account_sid"`
	ServiceSID      *string `json:"chat_service_sid"`
	ConversationSID string  `json:"conversation_sid"`
}

func (scope restScope) matches(config Config, conversationSID string) bool {
	// The URL scopes the request to the configured service. Some response
	// schemas omit chat_service_sid, but an explicit value must agree.
	return scope.AccountSID == config.AccountSID && scope.ConversationSID == conversationSID &&
		(scope.ServiceSID == nil || *scope.ServiceSID == config.ServiceSID)
}

func (client conversationsClient) checkDirect(ctx context.Context, config Config, conversationSID string) error {
	if !validSID(config.AccountSID, "AC") || !validSID(config.ServiceSID, "IS") || config.AuthToken == "" {
		return errors.New("Twilio REST credentials are invalid")
	}
	trusted, allowed := config.AllowedConversations[conversationSID]
	if !allowed || !validSID(conversationSID, "CH") || !e164Pattern.MatchString(trusted) {
		return errors.New("Twilio conversation is not allowlisted for SMS")
	}
	var page participantList
	if err := client.participants(ctx, config, conversationSID, 2, &page); err != nil {
		return err
	}
	return checkDirectPage(config, conversationSID, trusted, page)
}

func (client conversationsClient) participants(ctx context.Context, config Config, conversationSID string, size int, page *participantList) error {
	endpoint := client.conversationURL(config, conversationSID) + fmt.Sprintf("/Participants?PageSize=%d", size)
	response, err := client.request(ctx, config, http.MethodGet, endpoint, nil)
	if err != nil {
		return errors.New("could not verify Twilio participants")
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return fmt.Errorf("could not verify Twilio participants (HTTP %d)", response.StatusCode)
	}
	body, err := readBounded(response.Body, maxRESTBodyBytes)
	if err != nil {
		return errors.New("could not read Twilio participant list")
	}
	if json.Unmarshal(body, page) != nil {
		return errors.New("invalid Twilio participant list")
	}
	return nil
}

func checkDirectPage(config Config, conversationSID, trusted string, page participantList) error {
	// PageSize=2 reveals any second recipient. Refuse partial or ambiguous
	// results instead of following a URL supplied in the response.
	if len(page.Participants) != 1 || string(page.Meta.NextPageURL) != "null" {
		return errors.New("Twilio conversation must have exactly one participant")
	}
	participant := page.Participants[0]
	binding := participant.Binding
	if !participant.restScope.matches(config, conversationSID) || participant.Identity != "" ||
		binding.Type != "sms" || binding.Address != trusted || !e164Pattern.MatchString(binding.ProxyAddress) ||
		binding.ProxyAddress == trusted || binding.ProjectedAddress != "" {
		return errors.New("Twilio participant does not match the trusted direct SMS binding")
	}
	return nil
}

func (client conversationsClient) send(ctx context.Context, config Config, conversationSID, text string) (string, error) {
	if !validSMSReply(text) {
		return "", fmt.Errorf("%w: reply must be nonempty SMS text within %d UTF-16 code units", ErrRejected, maxSMSCodeUnits)
	}
	if err := client.checkDirect(ctx, config, conversationSID); err != nil {
		return "", fmt.Errorf("%w: %s", ErrRejected, err)
	}
	return client.postMessage(ctx, config, conversationSID, text, outboundAuthor)
}

func (client conversationsClient) postMessage(ctx context.Context, config Config, conversationSID, text, author string) (string, error) {
	return client.post(ctx, config, conversationSID, url.Values{"Author": {author}, "Body": {text}})
}
func (client conversationsClient) post(ctx context.Context, config Config, conversationSID string, form url.Values) (string, error) {
	endpoint := client.conversationURL(config, conversationSID) + "/Messages"
	response, err := client.request(ctx, config, http.MethodPost, endpoint, form)
	if err != nil {
		return "", errors.New("Twilio message acceptance could not be confirmed")
	}
	defer response.Body.Close()
	switch response.StatusCode {
	case http.StatusBadRequest, http.StatusUnauthorized, http.StatusForbidden, http.StatusNotFound,
		http.StatusMethodNotAllowed, http.StatusConflict, http.StatusRequestEntityTooLarge,
		http.StatusUnsupportedMediaType, http.StatusUnprocessableEntity, http.StatusTooManyRequests:
		return "", fmt.Errorf("%w (HTTP %d)", ErrRejected, response.StatusCode)
	}
	if response.StatusCode != http.StatusCreated {
		return "", fmt.Errorf("Twilio message acceptance could not be confirmed (HTTP %d)", response.StatusCode)
	}
	body, err := readBounded(response.Body, maxRESTBodyBytes)
	var receipt struct {
		restScope
		SID string `json:"sid"`
	}
	if err != nil || json.Unmarshal(body, &receipt) != nil || !validSID(receipt.SID, "IM") ||
		!receipt.restScope.matches(config, conversationSID) {
		return "", errors.New("Twilio message acceptance receipt could not be verified")
	}
	return receipt.SID, nil
}

func validSMSReply(text string) bool {
	if !utf8.ValidString(text) || strings.TrimSpace(text) == "" {
		return false
	}
	units := 0
	for _, char := range text {
		units += utf16.RuneLen(char)
		if units > maxSMSCodeUnits {
			return false
		}
	}
	return true
}

func (client conversationsClient) conversationURL(config Config, conversationSID string) string {
	return client.origin + "/v1/Services/" + config.ServiceSID + "/Conversations/" + conversationSID
}

func (client conversationsClient) request(ctx context.Context, config Config, method, endpoint string, form url.Values) (*http.Response, error) {
	var body io.Reader
	if form != nil {
		body = strings.NewReader(form.Encode())
	}
	req, err := http.NewRequestWithContext(ctx, method, endpoint, body)
	if err != nil {
		return nil, err
	}
	req.SetBasicAuth(config.AccountSID, config.AuthToken)
	if form != nil {
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("X-Twilio-Webhook-Enabled", "false")
	}
	return client.http.Do(req)
}
