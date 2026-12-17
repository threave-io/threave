package twilio

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"sort"
	"strings"
)

// A group has one projected SMS number and multiple ordinary SMS participants.
// The signed webhook identifies the sender, while REST identifies the audience.
type groupAudience struct{ key, title string }

var errNotGroup = errors.New("not a group for this number")

func (client conversationsClient) group(ctx context.Context, c Config, sid, sender, participant string) (groupAudience, error) {
	var empty groupAudience
	if !validSID(sid, "CH") || !e164Pattern.MatchString(c.GroupAddress) || c.AllowedConversations[sid] != "" {
		return empty, errNotGroup
	}
	var page participantList
	if err := client.participants(ctx, c, sid, 100, &page); err != nil {
		return empty, err
	}
	if len(page.Participants) < 3 {
		return empty, errNotGroup
	}
	if string(page.Meta.NextPageURL) != "null" {
		return empty, errors.New("incomplete group membership")
	}
	var numbers []string
	projected, matched := false, false
	seen := map[string]bool{}
	for _, p := range page.Participants {
		b := p.Binding
		if !p.restScope.matches(c, sid) || p.Identity != "" || b.Type != "sms" || b.ProxyAddress != "" || !validSID(p.SID, "MB") || seen[p.SID] {
			return empty, errNotGroup
		}
		seen[p.SID] = true
		if b.ProjectedAddress != "" {
			if projected || b.ProjectedAddress != c.GroupAddress || b.Address != "" {
				return empty, errNotGroup
			}
			projected = true
			continue
		}
		if !e164Pattern.MatchString(b.Address) || b.Address == c.GroupAddress || seen[b.Address] {
			return empty, errNotGroup
		}
		seen[b.Address] = true
		numbers = append(numbers, b.Address)
		if p.SID == participant && b.Address == sender {
			matched = true
		}
	}
	if !projected || !matched {
		return empty, errNotGroup
	}
	sort.Strings(numbers)
	title := strings.Join(numbers, ", ")
	return groupAudience{fmt.Sprintf("%x", sha256.Sum256([]byte(c.GroupAddress+"|"+title))), title}, nil
}

func (client conversationsClient) sendGroup(ctx context.Context, c Config, sid, sender, participant, key, text string) (string, error) {
	if key == "" || !validSMSReply(text) {
		return "", ErrRejected
	}
	audience, err := client.group(ctx, c, sid, sender, participant)
	if err != nil || audience.key != key {
		return "", fmt.Errorf("%w: group membership could not be confirmed", ErrRejected)
	}
	return client.postMessage(ctx, c, sid, text, c.GroupAddress)
}
