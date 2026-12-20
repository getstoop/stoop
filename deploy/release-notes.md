Stoop 0.38.0

Changes since 0.37.0:

- Admins can rename a deactivated person to free their username (681579e9)
- Mark a deactivated account on MessageAuthor and PublicProfile (ffb11b7f)
- Announce deactivation and reactivation as member_updated, DM partners included (0eea35bc)
- Deactivated accounts leave lists, counts and new conversations (4a157e0c)
- Mobile: a deactivated partner's conversation is read-only (cfe79b49)
- Web: a deactivated account leaves lists live and its DM turns read-only (ef3372ab)
- Web: mentions and reactors off the member list resolve by profile (539ee531)
- Mobile: an open conversation reloads on its people's memberUpdated (be4a4e8c)
- Count listed members in chat through the user directory, not by reading users (36966192)
- Refuse adding a deactivated account to a private channel (ba96379c)
- Deactivated accounts collect no Activity or mention rows (5c4a0f48)
- Restore activity_recipients_test.go; move the deactivated-recipient tests and check to their own files (2c5f6b2b)
- Put ListSpaceMembers' comment back above its query (d057409a)
- Resolve Activity recipients before the transaction on every path (f62fc710)
