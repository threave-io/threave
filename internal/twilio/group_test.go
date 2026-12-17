package twilio

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
)

func TestGroupEnrollmentAndAudience(t *testing.T) {
	f := newServiceFixture(t)
	delete(f.config.AllowedConversations, fixtureConversation)
	f.config.GroupAddress = fixtureProxy
	if !f.manage("connect").Groups {
		t.Fatal("missing group status")
	}
	var membership atomic.Int32
	var posted atomic.Int32
	old := twilioConversations
	twilioConversations = providerFixtureREST(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			if r.FormValue("Author") != fixtureProxy || r.FormValue("Body") != "Reply" {
				t.Error("incorrect outgoing group message")
			}
			posted.Add(1)
			w.WriteHeader(201)
			fmt.Fprint(w, fixtureMessageReceipt)
			return
		}
		if membership.Load() == 0 {
			fmt.Fprint(w, fixtureParticipantPage)
			return
		}
		other := "+15550100003"
		if membership.Load() > 1 {
			other = "+15550100004"
		}
		participant := func(id, field, address string) string {
			return fmt.Sprintf(`{%s,"sid":"MB%s","messaging_binding":{"type":"sms","%s":"%s"}}`, fixtureRESTScope, strings.Repeat(id, 32), field, address)
		}
		fmt.Fprintf(w, `{"participants":[%s,%s,%s],"meta":{"next_page_url":null}}`, participant("a", "address", fixtureSender), participant("b", "projected_address", fixtureProxy), participant("c", "address", other))
	})
	t.Cleanup(func() { twilioConversations = old })
	f.expectReceive(fixtureConversation, "a")
	f.step()
	if len(f.queued) != 0 || f.manage("").Conversations != 1 {
		t.Fatal("unknown direct enrolled")
	}
	membership.Store(1)
	f.expectReceive(fixtureConversation, "b")
	f.expectReceive(fixtureConversation, "b")
	f.db.Close()
	f.open()
	f.step()
	if len(f.queued) != 1 || f.queued[0].Content != "Group SMS from "+fixtureSender+": /clear" {
		t.Fatalf("group prompts: %+v", f.queued)
	}
	child, err := f.db.GetSession(f.ctx, f.queued[0].SessionID)
	if err != nil || child.Title != fixtureSender+", +15550100003" {
		t.Fatal("group title", child.Title, err)
	}
	f.finish(f.queued[0], "Reply", true)
	f.step()
	if posted.Load() != 1 {
		t.Fatal("expected first group reply")
	}
	form := providerFixtureForm()
	form.Set("MessageSid", "IM"+strings.Repeat("c", 32))
	form.Set("ParticipantSid", "MB"+strings.Repeat("c", 32))
	form.Set("Author", "+15550100003")
	r := providerFixtureRequest("/twilio/private", form.Encode(), providerFixtureSignature(fixturePublicURL, form))
	w := httptest.NewRecorder()
	f.service.webhookHandler().ServeHTTP(w, r)
	if w.Code != http.StatusNoContent {
		t.Fatal(w.Code)
	}
	f.step()
	if len(f.queued) != 2 || f.queued[1].SessionID != child.ID || !strings.HasPrefix(f.queued[1].Content, "Group SMS from +15550100003: ") {
		t.Fatal("expected same child")
	}
	membership.Store(2)
	f.finish(f.queued[1], "Stale", true)
	f.step()
	if posted.Load() != 1 || f.manage("").Failed != 1 {
		t.Fatal("sent after membership change")
	}
	f.expectReceive(fixtureConversation, "d")
	f.step()
	if len(f.queued) != 3 || f.queued[2].SessionID == child.ID {
		t.Fatal("reused prior membership history")
	}
}

func TestGroupSignedSenderAndProjectedAddress(t *testing.T) {
	cfg := providerFixtureConfig()
	delete(cfg.AllowedConversations, fixtureConversation)
	form := providerFixtureForm()
	validate := func() error {
		r := providerFixtureRequest("/twilio/private", form.Encode(), providerFixtureSignature(fixturePublicURL, form))
		_, err := cfg.Validate(r)
		return err
	}
	if validate() != ErrIgnore {
		t.Fatal("accepted group before configuration")
	}
	cfg.GroupAddress = fixtureProxy
	if err := validate(); err != nil {
		t.Fatal(err)
	}
	form.Set("Author", fixtureProxy)
	if validate() != ErrIgnore {
		t.Fatal("accepted own reply")
	}
	form.Set("Author", fixtureSender)
	form.Set("ParticipantSid", "")
	if validate() != ErrIgnore {
		t.Fatal("accepted missing sender")
	}
}
