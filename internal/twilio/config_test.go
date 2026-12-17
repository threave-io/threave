package twilio

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestProviderLoadConfig(t *testing.T) {
	home := t.TempDir()
	t.Setenv("HOME", home)
	dir := filepath.Join(home, ".config", "threave", "twilio")
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "private.json")
	cfg := providerFixtureConfig()
	writeConfig := func(config Config, mode os.FileMode) {
		t.Helper()
		data, err := json.Marshal(config)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, data, 0600); err != nil {
			t.Fatal(err)
		}
		if err := os.Chmod(path, mode); err != nil {
			t.Fatal(err)
		}
	}
	writeConfig(cfg, 0600)
	got, err := LoadConfig("private")
	if err != nil || got.AuthToken != cfg.AuthToken || got.Identity() != cfg.Identity() {
		t.Fatal("could not load matching private configuration")
	}
	groupConfig := cfg
	groupConfig.GroupAddress = fixtureProxy
	groupConfig.AllowedConversations = nil
	writeConfig(groupConfig, 0600)
	if g, err := LoadConfig("private"); err != nil || g.GroupAddress != fixtureProxy {
		t.Fatal("group-only config", err)
	}
	groupConfig.GroupAddress = "bad"
	writeConfig(groupConfig, 0600)
	if _, err := LoadConfig("private"); err == nil {
		t.Fatal("accepted invalid group number")
	}
	writeConfig(cfg, 0600)
	for _, alias := range []string{"../private", "", "/private", "a/b", "a%2fb", "my bot", "private.json"} {
		if _, err := LoadConfig(alias); err == nil {
			t.Errorf("LoadConfig(%q) accepted an invalid alias", alias)
		}
	}
	if err := os.Symlink(path, filepath.Join(dir, "link.json")); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadConfig("link"); err == nil {
		t.Fatal("LoadConfig accepted a symlink")
	}
	writeConfig(cfg, 0640)
	if _, err := LoadConfig("private"); err == nil {
		t.Fatal("LoadConfig accepted configuration readable by group")
	}
	for _, webhook := range []string{
		"http://hooks.example.com/twilio/private", "https://secret@hooks.example.com/twilio/private",
		"https://hooks.example.com/twilio/other", fixturePublicURL + "/", fixturePublicURL + "?token=secret",
		fixturePublicURL + "#secret", "https://hooks.example.com/twilio/%70rivate",
	} {
		cfg.WebhookURL = webhook
		writeConfig(cfg, 0600)
		if _, err := LoadConfig("private"); err == nil || strings.Contains(err.Error(), "secret") {
			t.Fatal("LoadConfig accepted a bad webhook URL or exposed its contents")
		}
	}
	cfg.WebhookURL = fixturePublicURL
	cfg.AllowedConversations[fixtureConversation] = "whatsapp:" + fixtureSender
	writeConfig(cfg, 0600)
	if _, err := LoadConfig("private"); err == nil {
		t.Fatal("LoadConfig accepted a non-SMS allowlist address")
	}
	if err := os.WriteFile(path, []byte(`{"synthetic-secret-key": true}`), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := LoadConfig("private"); err == nil || strings.Contains(err.Error(), "synthetic-secret-key") {
		t.Fatal("LoadConfig accepted an unknown field or leaked a JSON field name")
	}
}

func TestProviderIdentityFollowsRouting(t *testing.T) {
	const other = "CHbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	cfg := providerFixtureConfig()
	cfg.AllowedConversations[other] = "+15550100003"
	reordered := providerFixtureConfig()
	reordered.AllowedConversations = map[string]string{other: "+15550100003", fixtureConversation: fixtureSender}
	reordered.AuthToken = "rotated-token"
	if len(cfg.Identity()) != 64 || reordered.Identity() != cfg.Identity() {
		t.Fatal("identity must remain stable across reordered config and token rotation")
	}
	for name, mutate := range map[string]func(*Config){
		"sender":  func(c *Config) { c.AllowedConversations[fixtureConversation] = fixtureProxy },
		"account": func(c *Config) { c.AccountSID = "ACbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
		"service": func(c *Config) { c.ServiceSID = "ISbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
		"url":     func(c *Config) { c.WebhookURL = "https://other.example.com/twilio/private" },
	} {
		t.Run(name, func(t *testing.T) {
			changed := providerFixtureConfig()
			changed.AllowedConversations[other] = cfg.AllowedConversations[other]
			mutate(&changed)
			if changed.Identity() == cfg.Identity() {
				t.Fatal("routing change did not change identity")
			}
		})
	}
}
