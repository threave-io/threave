package twilio

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

const (
	fixtureConversationPath = "/v1/Services/" + fixtureService + "/Conversations/" + fixtureConversation
	fixtureRESTScope        = `"account_sid":"` + fixtureAccount + `","conversation_sid":"` + fixtureConversation + `"`
	fixtureRESTParticipant  = `{` + fixtureRESTScope + `,"sid":"` + fixtureParticipant + `","identity":null,` +
		`"messaging_binding":{"type":"sms","address":"` + fixtureSender + `","proxy_address":"` + fixtureProxy + `"},` +
		`"attributes":"{}","date_created":"2026-01-01T00:00:00Z","last_read_message_index":null}`
	fixtureParticipantPage = `{"participants":[` + fixtureRESTParticipant + `],"meta":{"next_page_url":null,"page":0,"page_size":2,"key":"participants"}}`
	fixtureMessageReceipt  = `{` + fixtureRESTScope + `,"sid":"` + fixtureMessage + `","index":0,` +
		`"author":"Threave","body":"Synthetic reply","media":null,"participant_sid":null,"delivery":null,"attributes":"{}"}`
)

func providerFixtureREST(t *testing.T, handler http.HandlerFunc) conversationsClient {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		account, token, ok := r.BasicAuth()
		if !ok || account != fixtureAccount || token != fixtureToken {
			t.Error("expected configured Twilio Basic Auth credentials")
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		handler(w, r)
	}))
	t.Cleanup(server.Close)
	return conversationsClient{origin: server.URL, http: twilioConversations.http}
}

func TestProviderCheckDirectVerifiesCompleteParticipantBinding(t *testing.T) {
	for _, tc := range []struct {
		name, body string
		valid      bool
	}{
		{"documented participant response without service SID", fixtureParticipantPage, true},
		{"matching explicit service SID", strings.Replace(fixtureParticipantPage, fixtureRESTScope,
			fixtureRESTScope+`,"chat_service_sid":"`+fixtureService+`"`, 1), true},
		{"conflicting service SID", strings.Replace(fixtureParticipantPage, fixtureRESTScope,
			fixtureRESTScope+`,"chat_service_sid":"ISbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"`, 1), false},
		{"wrong account", strings.Replace(fixtureParticipantPage, fixtureAccount, "ACbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", 1), false},
		{"wrong conversation", strings.Replace(fixtureParticipantPage, fixtureConversation, "CHbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", 1), false},
		{"wrong sender", strings.Replace(fixtureParticipantPage, fixtureSender, "+15550100003", 1), false},
		{"missing proxy", strings.Replace(fixtureParticipantPage, fixtureProxy, "", 1), false},
		{"same sender and proxy", strings.Replace(fixtureParticipantPage, fixtureProxy, fixtureSender, 1), false},
		{"group projection", strings.Replace(fixtureParticipantPage, `"type":"sms"`, `"projected_address":"+15550100004","type":"sms"`, 1), false},
		{"SDK identity", strings.Replace(fixtureParticipantPage, `"identity":null`, `"identity":"test-user"`, 1), false},
		{"WhatsApp binding", strings.Replace(fixtureParticipantPage, `"sms"`, `"whatsapp"`, 1), false},
		{"second participant", strings.Replace(fixtureParticipantPage, fixtureRESTParticipant, fixtureRESTParticipant+","+fixtureRESTParticipant, 1), false},
		{"empty list", strings.Replace(fixtureParticipantPage, fixtureRESTParticipant, "", 1), false},
		{"more pages", strings.Replace(fixtureParticipantPage, `"next_page_url":null`, `"next_page_url":"/page2"`, 1), false},
		{"missing page info", `{"participants":[` + fixtureRESTParticipant + `]}`, false},
		{"malformed response", `{"participants":`, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := providerFixtureREST(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet || r.URL.Path != fixtureConversationPath+"/Participants" ||
					r.URL.Query().Get("PageSize") != "2" {
					t.Errorf("unexpected participant request %s %s", r.Method, r.URL)
					w.WriteHeader(http.StatusBadRequest)
					return
				}
				io.WriteString(w, tc.body)
			})
			err := client.checkDirect(context.Background(), providerFixtureConfig(), fixtureConversation)
			if (err == nil) != tc.valid {
				t.Errorf("checkDirect error = %v, valid = %v", err, tc.valid)
			}
		})
	}
}

func TestProviderSendRechecksBindingAndDoesNotRetry(t *testing.T) {
	const text = "Café + tea & a reply"
	for _, tc := range []struct {
		name                     string
		status                   int
		body                     string
		accepted, rejected, post bool
	}{
		{"documented receipt without service SID", http.StatusCreated, fixtureMessageReceipt, true, false, true},
		{"matching explicit service SID", http.StatusCreated, strings.Replace(fixtureMessageReceipt, fixtureRESTScope,
			fixtureRESTScope+`,"chat_service_sid":"`+fixtureService+`"`, 1), true, false, true},
		{"conflicting explicit service SID", http.StatusCreated, strings.Replace(fixtureMessageReceipt, fixtureRESTScope,
			fixtureRESTScope+`,"chat_service_sid":"ISbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"`, 1), false, false, true},
		{"wrong conversation in receipt", http.StatusCreated,
			strings.Replace(fixtureMessageReceipt, fixtureConversation, "CHbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", 1), false, false, true},
		{"missing account in receipt", http.StatusCreated, `{"sid":"` + fixtureMessage + `","conversation_sid":"` + fixtureConversation + `"}`, false, false, true},
		{"bad request", http.StatusBadRequest, fixtureToken, false, true, true},
		{"rate limited", http.StatusTooManyRequests, fixtureToken, false, true, true},
		{"request timeout", http.StatusRequestTimeout, fixtureToken, false, false, true},
		{"server error", http.StatusServiceUnavailable, fixtureToken, false, false, true},
		{"redirect", http.StatusTemporaryRedirect, "", false, false, true},
		{"broken receipt", http.StatusCreated, `{"sid":`, false, false, true},
		{"no receipt", http.StatusCreated, "", false, false, true},
		{"connection lost after POST", 0, "", false, false, true},
		{"preflight rejected", 0, "", false, true, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var reads, sends atomic.Int32
			client := providerFixtureREST(t, func(w http.ResponseWriter, r *http.Request) {
				switch {
				case r.Method == http.MethodGet && r.URL.Path == fixtureConversationPath+"/Participants":
					reads.Add(1)
					page := fixtureParticipantPage
					if !tc.post {
						page = strings.Replace(page, fixtureProxy, "", 1)
					}
					io.WriteString(w, page)
				case r.Method == http.MethodPost && r.URL.Path == fixtureConversationPath+"/Messages":
					sends.Add(1)
					if reads.Load() != 1 || r.Header.Get("X-Twilio-Webhook-Enabled") != "false" ||
						r.ParseForm() != nil || r.PostForm.Get("Author") != "Threave" || r.PostForm.Get("Body") != text ||
						len(r.PostForm) != 2 {
						t.Error("send must follow the direct check and post only the author and unmodified reply")
					}
					if tc.status == 0 {
						conn, _, err := w.(http.Hijacker).Hijack()
						if err != nil {
							t.Error(err)
							return
						}
						conn.Close()
						return
					}
					if tc.status == http.StatusTemporaryRedirect {
						w.Header().Set("Location", r.URL.Path)
					}
					w.WriteHeader(tc.status)
					io.WriteString(w, tc.body)
				default:
					t.Errorf("unexpected REST request %s %s", r.Method, r.URL)
					w.WriteHeader(http.StatusBadRequest)
				}
			})
			sid, err := client.send(context.Background(), providerFixtureConfig(), fixtureConversation, text)
			wantSID, wantSends := "", int32(0)
			if tc.accepted {
				wantSID = fixtureMessage
			}
			if tc.post {
				wantSends = 1
			}
			if sid != wantSID || (err == nil) != tc.accepted || errors.Is(err, ErrRejected) != tc.rejected ||
				strings.Contains(fmt.Sprint(err), fixtureToken) || reads.Load() != 1 || sends.Load() != wantSends {
				t.Fatalf("send = (%q, %v), participant requests = %d, message requests = %d", sid, err, reads.Load(), sends.Load())
			}
		})
	}
}

func TestProviderSendRejectsUnsupportedLengthBeforeREST(t *testing.T) {
	client := providerFixtureREST(t, func(w http.ResponseWriter, r *http.Request) {
		t.Error("sent REST request for unsupported reply")
		w.WriteHeader(http.StatusBadRequest)
	})
	for _, reply := range []string{"", "  ", strings.Repeat("a", 1601), strings.Repeat("💬", 801), "\xff"} {
		sid, err := client.send(context.Background(), providerFixtureConfig(), fixtureConversation, reply)
		if sid != "" || !errors.Is(err, ErrRejected) {
			t.Errorf("send returned (%q, %v), want definite rejection", sid, err)
		}
	}
}
