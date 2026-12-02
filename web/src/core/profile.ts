import { timestampMs } from "@bufbuild/protobuf/wkt";
import type { User } from "../gen/stoop/auth/v1/auth_pb";
import type { Member } from "../gen/stoop/chat/v1/member_pb";
import type { Space } from "../gen/stoop/chat/v1/space_pb";

// What a person may say about themselves: the server's own caps, mirrored
// so the fields count down rather than let a save fail
// (internal/auth/profile.go).
export const DISPLAY_NAME_MAX = 50;
export const PRONOUNS_MAX = 40;
export const BIO_MAX = 300;

export type ProfileDraft = {
  displayName: string;
  username: string;
  pronouns: string;
  bio: string;
  // Left out by a form without the switch.
  showLocalTime?: boolean;
};

export type ProfileEdits = {
  displayName: string;
  username?: string;
  pronouns?: string;
  bio?: string;
  showLocalTime?: boolean;
};

// The UpdateProfile request for a form's fields, or null when they all say
// what the server has. The display name always goes, as the request
// requires it; the rest go only when changed. The stored display name is
// trimmed too: a login provider's may carry stray spaces, which aren't an edit.
export function profileEdits(
  me: Pick<
    User,
    "displayName" | "username" | "pronouns" | "bio" | "showLocalTime"
  >,
  draft: ProfileDraft,
): ProfileEdits | null {
  const displayName = draft.displayName.trim();
  const username = draft.username.trim();
  const usernameChanged = username !== me.username;
  const pronounsChanged = draft.pronouns !== me.pronouns;
  const bioChanged = draft.bio !== me.bio;
  const showLocalTimeChanged =
    draft.showLocalTime !== undefined &&
    draft.showLocalTime !== me.showLocalTime;
  if (
    displayName === me.displayName.trim() &&
    !usernameChanged &&
    !pronounsChanged &&
    !bioChanged &&
    !showLocalTimeChanged
  ) {
    return null;
  }
  return {
    displayName,
    username: usernameChanged ? username : undefined,
    pronouns: pronounsChanged ? draft.pronouns : undefined,
    bio: bioChanged ? draft.bio : undefined,
    showLocalTime: showLocalTimeChanged ? draft.showLocalTime : undefined,
  };
}

export type SharedSpace = { space: Space; member: Member };

// The spaces a profile page lists: each of the reader's spaces the person
// is in too, with their standing there, longest-held first. `members`
// runs beside `spaces`; a slot is empty where they are not a member, or
// where the answer has not arrived yet.
export function sharedSpaces(
  spaces: Space[],
  members: (Member | null | undefined)[],
): SharedSpace[] {
  const shared: SharedSpace[] = [];
  spaces.forEach((space, index) => {
    const member = members[index];
    if (member) shared.push({ space, member });
  });
  const joined = (row: SharedSpace) =>
    row.member.joinedAt ? timestampMs(row.member.joinedAt) : 0;
  return shared.sort((left, right) => joined(left) - joined(right));
}
