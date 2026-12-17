package twilio

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
)

const maxConfigBytes = 128 << 10

var (
	aliasPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`)
	e164Pattern  = regexp.MustCompile(`^\+[1-9][0-9]{1,14}$`)
)

type Config struct {
	GroupAddress         string            `json:"group_address,omitempty"`
	AccountSID           string            `json:"account_sid"`
	AuthToken            string            `json:"auth_token"`
	ServiceSID           string            `json:"service_sid"`
	WebhookURL           string            `json:"webhook_url"`
	AllowedConversations map[string]string `json:"allowed_conversations"`
}

func LoadConfig(name string) (Config, error) {
	if !aliasPattern.MatchString(name) {
		return Config{}, errors.New("invalid Twilio configuration alias")
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return Config{}, errors.New("cannot locate Twilio configuration directory")
	}
	path := filepath.Join(home, ".config", "threave", "twilio", name+".json")
	info, err := os.Lstat(path)
	if err != nil {
		return Config{}, errors.New("cannot read Twilio configuration file")
	}
	if !privateConfigFile(info) {
		return Config{}, errors.New("Twilio configuration must be a regular file with mode 0600")
	}
	file, err := os.Open(path)
	if err != nil {
		return Config{}, errors.New("cannot open Twilio configuration file")
	}
	defer file.Close()
	opened, err := file.Stat()
	if err != nil || !os.SameFile(info, opened) || !privateConfigFile(opened) {
		return Config{}, errors.New("Twilio configuration changed while opening")
	}
	data, err := readBounded(file, maxConfigBytes)
	if err != nil {
		return Config{}, errors.New("cannot read Twilio configuration or it exceeds the size limit")
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	var config Config
	if decoder.Decode(&config) != nil || decoder.Decode(new(any)) != io.EOF {
		return Config{}, errors.New("invalid Twilio configuration JSON")
	}
	if !validSID(config.AccountSID, "AC") || !validSID(config.ServiceSID, "IS") {
		return Config{}, errors.New("Twilio configuration requires valid Account and Conversations Service SIDs")
	}
	if strings.TrimSpace(config.AuthToken) == "" || strings.TrimSpace(config.AuthToken) != config.AuthToken {
		return Config{}, errors.New("Twilio configuration requires an Auth Token")
	}
	webhook, err := parseWebhookURL(config.WebhookURL)
	if err != nil || webhook.Path != "/twilio/"+name {
		return Config{}, errors.New("Twilio webhook URL must be an exact HTTPS URL with the path /twilio/<alias>")
	}
	if config.GroupAddress != "" && !e164Pattern.MatchString(config.GroupAddress) {
		return Config{}, errors.New("Twilio group_address must be an E.164 phone number")
	}
	if len(config.AllowedConversations) == 0 && config.GroupAddress == "" {
		return Config{}, errors.New("Twilio configuration requires at least one allowed conversation")
	}
	for sid, sender := range config.AllowedConversations {
		if !validSID(sid, "CH") || !e164Pattern.MatchString(sender) {
			return Config{}, errors.New("Twilio allowlist requires Conversation SIDs and E.164 phone numbers")
		}
	}
	return config, nil
}

func privateConfigFile(info os.FileInfo) bool {
	return info.Mode() == 0600
}

func parseWebhookURL(value string) (*url.URL, error) {
	parsed, err := url.Parse(value)
	if err != nil || parsed.Scheme != "https" || parsed.Hostname() == "" || parsed.User != nil ||
		parsed.RawQuery != "" || parsed.ForceQuery || strings.Contains(value, "#") ||
		parsed.EscapedPath() != parsed.Path {
		return nil, errors.New("invalid Twilio webhook URL")
	}
	return parsed, nil
}

// Identity pins direct routing. Optional group routing is independently pinned by the group membership key. Rotating the Auth Token
// does not change where existing work may be delivered.
func (c Config) Identity() string {
	// encoding/json sorts string map keys and delimits each field unambiguously.
	data, _ := json.Marshal(struct {
		AccountSID           string            `json:"account_sid"`
		ServiceSID           string            `json:"service_sid"`
		WebhookURL           string            `json:"webhook_url"`
		AllowedConversations map[string]string `json:"allowed_conversations"`
	}{
		AccountSID: c.AccountSID, ServiceSID: c.ServiceSID, WebhookURL: c.WebhookURL,
		AllowedConversations: c.AllowedConversations,
	})
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}

func validSID(value, prefix string) bool {
	if len(value) != 34 || !strings.HasPrefix(value, prefix) {
		return false
	}
	var decoded [16]byte
	_, err := hex.Decode(decoded[:], []byte(value[2:]))
	return err == nil
}

func readBounded(reader io.Reader, limit int64) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(reader, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(data)) > limit {
		return nil, errors.New("size limit exceeded")
	}
	return data, nil
}
