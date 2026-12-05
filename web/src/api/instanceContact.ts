// The server contact's rules as the forms that set it check them before
// asking: Server admin's Identity card and the setup wizard's Contact
// step. The wording is the server's (internal/instance/instance_contact.go),
// which has the last word on what a contact may be.

export const MAX_CONTACT_LENGTH = 500;

export const CONTACT_PLACEHOLDER = "https://… or name@example.org";

export const CONTACT_NOT_REMOVED = "A contact can be changed, but not removed.";

export const CONTACT_INVALID =
  "Enter a link that starts with https://, or one email address.";
