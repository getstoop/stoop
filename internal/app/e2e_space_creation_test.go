package app_test

import (
	"strings"
	"testing"
	"time"
)

// Who can create spaces, over HTTP: server admins always; with the
// setting on server and space admins, also whoever owns or administers a
// space right now; never a plain member or a bot.
func TestE2ESpaceCreation(t *testing.T) {
	server := newHarness(t)
	casey := server.person("casey") // the admin
	olive, adam, mia := server.person("olive"), server.person("adam"), server.person("mia")
	const refusal = "you don't have permission to create spaces on this server"
	create := func(token string) reply {
		return server.rpc(token, "stoop.chat.v1.ChatService/CreateSpace", map[string]any{"name": "Shed"})
	}
	setRole := func(spaceID, person, role string) {
		server.rpc(olive, "stoop.chat.v1.ChatService/SetMemberRole", map[string]any{
			"spaceId": spaceID, "userId": server.userID(person), "role": role,
		}).expect(t, "ok")
	}

	yard, _ := server.ownedSpace(casey, olive, "Yard")
	server.join(adam, server.invite(olive, yard))
	server.join(mia, server.invite(olive, yard))
	bot := server.bot(casey, "uptime")
	server.addBot(casey, bot, yard)
	botToken := server.botToken(casey, bot, yard, "space.read")

	// The default: server admins only.
	create(casey).expect(t, "ok")
	create(olive).expect(t, "permission_denied", refusal)
	create(mia).expect(t, "permission_denied", refusal)

	server.rpc(casey, instanceService+"UpdateSettings", map[string]any{"spaceCreation": "SPACE_CREATION_POLICY_SPACE_ADMINS"}).expect(t, "ok")
	create(casey).expect(t, "ok")
	create(olive).expect(t, "ok")
	create(mia).expect(t, "permission_denied", refusal)
	create(botToken).expect(t, "permission_denied", "isn't allowed to create spaces")

	// A space admin may; one made a member again may not.
	setRole(yard, mia, "SPACE_ROLE_ADMIN")
	create(mia).expect(t, "ok")
	setRole(yard, adam, "SPACE_ROLE_ADMIN")
	setRole(yard, adam, "SPACE_ROLE_MEMBER")
	create(adam).expect(t, "permission_denied", refusal)

	// The withdrawn choice is refused.
	server.rpc(casey, instanceService+"UpdateSettings", map[string]any{"spaceCreation": 2}).expect(t, "invalid_argument")
}

// Every socket the creator has open when they create a space hears of it,
// and then what happens in it, without reconnecting.
func TestE2ESpaceCreatedWhileConnected(t *testing.T) {
	server := newHarness(t)
	casey := server.person("casey") // the admin
	sockets := []func() string{server.listen(casey), server.listen(casey)}
	hear := func(text string) {
		t.Helper()
		for index, frames := range sockets {
			deadline := time.Now().Add(2 * time.Second)
			for !strings.Contains(frames(), text) {
				if time.Now().After(deadline) {
					t.Errorf("socket %d never heard %q", index, text)
					break
				}
				time.Sleep(10 * time.Millisecond)
			}
		}
	}

	_, general := server.space(casey, "Maple Street")
	hear("Maple Street")
	server.send(casey, general, "first post").expect(t, "ok")
	hear("first post")
}
