package twilio

import (
	"crypto/hmac"
	"crypto/sha1"
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strings"
	"testing"
)

const (
	fixtureAccount      = "ACaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	fixtureService      = "ISaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	fixtureConversation = "CHaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	fixtureParticipant  = "MBaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	fixtureMessage      = "IMaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	fixtureSender       = "+15550100001"
	fixtureProxy        = "+15550100002"
	fixtureToken        = "synthetic-auth-token"
	fixturePublicURL    = "https://hooks.example.com/twilio/private"
)

func providerFixtureConfig() Config {
	return Config{
		AccountSID: fixtureAccount, AuthToken: fixtureToken, ServiceSID: fixtureService,
		WebhookURL: fixturePublicURL, AllowedConversations: map[string]string{fixtureConversation: fixtureSender},
	}
}

func providerFixtureForm() url.Values {
	return url.Values{
		"EventType": {"onMessageAdded"}, "AccountSid": {fixtureAccount}, "ChatServiceSid": {fixtureService},
		"ConversationSid": {fixtureConversation}, "MessageSid": {fixtureMessage},
		"ParticipantSid": {fixtureParticipant}, "Author": {fixtureSender}, "Body": {"  Text + café & tea.\n"},
		"Media": {"[]"}, "SomeNewField": {"signed too"},
	}
}

func providerFixtureSignature(publicURL string, form url.Values) string {
	entries := make([]string, 0, len(form))
	for name, values := range form {
		for _, value := range values {
			entries = append(entries, name+value)
		}
	}
	sort.Strings(entries)
	mac := hmac.New(sha1.New, []byte(fixtureToken))
	mac.Write([]byte(publicURL + strings.Join(entries, "")))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func providerFixtureRequest(path, form, signature string) *http.Request {
	r := httptest.NewRequest(http.MethodPost, "http://127.0.0.1:18491"+path, strings.NewReader(form))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
	r.Header.Set("X-Twilio-Signature", signature)
	r.Header.Set("X-Forwarded-Host", "untrusted.example.com")
	r.Header.Set("X-Forwarded-Proto", "http")
	return r
}

func TestPublishedTwilioSignatureExample(t *testing.T) {
	form := url.Values{
		"CallSid": {"CA1234567890ABCDE"}, "Caller": {"+14158675310"}, "Digits": {"1234"},
		"From": {"+14158675310"}, "To": {"+18005551212"},
	}
	// https://www.twilio.com/docs/usage/security#explore-the-algorithm-yourself
	if !validFormSignature("https://example.com/myapp.php?foo=1&bar=2", "12345", form, "L/OH5YylLD5NRKLltdqwSvS0BnU=") {
		t.Fatal("published example signature did not validate")
	}
}

func TestProviderValidateAcceptsSignedDirectText(t *testing.T) {
	cfg := providerFixtureConfig()
	form := providerFixtureForm()
	r := providerFixtureRequest("/twilio/private", form.Encode(), providerFixtureSignature(fixturePublicURL, form))
	got, err := cfg.Validate(r)
	want := Inbound{ConversationSID: fixtureConversation, MessageSID: fixtureMessage, Author: fixtureSender, Body: form.Get("Body")}
	if err != nil || got != want {
		t.Fatalf("Validate = (%+v, %v), want (%+v, nil)", got, err, want)
	}
}

func TestProviderValidateIgnoresUnsupportedEvents(t *testing.T) {
	for _, tc := range []struct {
		name, key, value string
	}{
		{"unrelated event", "EventType", "onMessageUpdated"},
		{"wrong account", "AccountSid", "ACbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"},
		{"missing account", "AccountSid", ""},
		{"wrong service", "ChatServiceSid", "ISbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"},
		{"missing service", "ChatServiceSid", ""},
		{"untrusted conversation", "ConversationSid", "CHbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"},
		{"untrusted author", "Author", "+15550100003"},
		{"own author", "Author", "Threave"},
		{"SDK source", "Source", "SDK"},
		{"SDK identity", "ClientIdentity", "chat-user"},
		{"message without a participant", "ParticipantSid", ""},
		{"empty text", "Body", " "},
		{"media", "Media", `[{"Sid":"synthetic"}]`},
		{"invalid media", "Media", `{"Sid":"synthetic"}`},
	} {
		t.Run(tc.name, func(t *testing.T) {
			form := providerFixtureForm()
			if tc.value == "" {
				form.Del(tc.key)
			} else {
				form.Set(tc.key, tc.value)
			}
			r := providerFixtureRequest("/twilio/private", form.Encode(), providerFixtureSignature(fixturePublicURL, form))
			got, err := providerFixtureConfig().Validate(r)
			if got != (Inbound{}) || !errors.Is(err, ErrIgnore) {
				t.Fatalf("Validate = (%+v, %v), want empty inbound and ErrIgnore", got, err)
			}
		})
	}
}

func TestProviderValidateRejectsUnauthenticOrMalformedRequests(t *testing.T) {
	for _, name := range []string{
		"missing signature", "multiple signatures", "wrong public URL", "wrong path", "query added",
		"tampered form", "tampered new field", "duplicate form field", "wrong method", "wrong content type",
		"oversized form", "invalid escape", "invalid message SID",
	} {
		t.Run(name, func(t *testing.T) {
			form := providerFixtureForm()
			if name == "invalid message SID" {
				form.Set("MessageSid", "SMaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
			}
			publicURL, path, encoded := fixturePublicURL, "/twilio/private", form.Encode()
			switch name {
			case "wrong public URL":
				publicURL = "http://127.0.0.1:18491/twilio/private"
			case "wrong path":
				path = "/twilio/%70rivate"
			case "query added":
				path += "?AccountSid=" + fixtureAccount
			case "tampered form":
				form.Set("Body", "edited")
				encoded = form.Encode()
				form.Set("Body", providerFixtureForm().Get("Body"))
			case "tampered new field":
				encoded = strings.Replace(encoded, "signed+too", "changed", 1)
			case "duplicate form field":
				encoded += "&Author=" + url.QueryEscape(fixtureSender)
			case "oversized form":
				encoded += "&Padding=" + strings.Repeat("x", maxWebhookBytes)
			case "invalid escape":
				encoded += "&Bad=%"
			}
			r := providerFixtureRequest(path, encoded, providerFixtureSignature(publicURL, form))
			switch name {
			case "missing signature":
				r.Header.Del("X-Twilio-Signature")
			case "multiple signatures":
				r.Header.Add("X-Twilio-Signature", r.Header.Get("X-Twilio-Signature"))
			case "wrong method":
				r.Method = http.MethodGet
			case "wrong content type":
				r.Header.Set("Content-Type", "application/json")
			}
			got, err := providerFixtureConfig().Validate(r)
			if got != (Inbound{}) || err == nil || errors.Is(err, ErrIgnore) {
				t.Fatalf("Validate = (%+v, %v), want empty inbound and rejection", got, err)
			}
		})
	}
}
