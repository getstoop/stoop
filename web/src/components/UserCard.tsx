import { timestampDate } from "@bufbuild/protobuf/wkt";
import { ConnectError } from "@connectrpc/connect";
import { useNavigate } from "@tanstack/react-router";
import { useMember, useUserProfile } from "../api/queries";
import { roleLabel } from "../core/permissions";
import { presenceClass, presenceLabel } from "../core/presence";
import { useAnchoredCard } from "../hooks/useAnchoredCard";
import { useUserActions } from "../hooks/useUserActions";
import { useConnectionStore } from "../stores/connection";
import { Avatar } from "./Avatar";
import { BioText } from "./BioText";
import { BotMark } from "./BotMark";
import { DeletedMark } from "./DeletedMark";
import { DotsMenu } from "./DotsMenu";
import { ChatBubbleIcon, PencilIcon } from "./Icons";
import { ProfileLink } from "./ProfileLink";

// A small profile card, anchored below the element that opened it. Who
// they are comes from GetUserProfile, so it is the same in a space and in
// a direct message and always fresh — a renamed user shows their current
// name even on an old message. What they are *here* (role, badges, join
// date) comes from the membership, which a DM (spaceId "") has none of.
// Message is the one most people came for, so it is the button; on your
// own card it opens your notes, the conversation with only you in it, and
// sits quietly beside Edit profile. Nobody can start a conversation with
// a deactivated account, so its card has no Message. View profile, and the face and name
// at the top, lead to their profile page. The rest (copy a mention,
// manage, block) wait in a ⋮ menu beside them (hooks/useUserActions.ts).
export function UserCard({
  spaceId,
  userId,
  anchor,
  onClose,
}: {
  spaceId: string;
  userId: string;
  anchor: DOMRect;
  onClose: () => void;
}) {
  const profileQuery = useUserProfile(userId);
  const profile = profileQuery.data;
  const memberQuery = useMember(spaceId, userId);
  const member = memberQuery.data;
  const { error, isLoading } = profileQuery;
  const navigate = useNavigate();
  const isOnline = useConnectionStore((s) => s.online.has(userId));
  const dnd = useConnectionStore((s) => s.dnd[userId]);
  const { ref, style } = useAnchoredCard(anchor, onClose);
  const { isSelf, bot, name, message, items } = useUserActions({
    spaceId,
    userId,
    profile,
    beforeLeaving: onClose,
  });

  return (
    <div
      ref={ref}
      className="user-card popover"
      role="dialog"
      aria-label="Member profile"
      style={style}
    >
      {isLoading && <p className="muted">Loading…</p>}
      {error && (
        <p className="error" role="alert">
          {error instanceof ConnectError ? error.rawMessage : String(error)}
        </p>
      )}
      {profile && (
        <>
          <ProfileLink
            spaceId={spaceId}
            userId={userId}
            self={isSelf}
            className="user-card-header"
            onClick={onClose}
          >
            <Avatar
              name={profile.displayName || profile.username}
              fileId={profile.avatarFileId}
              kind={profile.kind}
            />
            <div className="user-card-names">
              <strong>
                {profile.displayName || profile.username}
                <BotMark kind={profile.kind} />
                <DeletedMark deleted={profile.deleted} />
                {profile.pronouns && (
                  <span className="user-card-pronouns">
                    {" "}
                    · {profile.pronouns}
                  </span>
                )}
              </strong>
              <span className="muted">
                @{profile.username} ·{" "}
                {bot ? (
                  "bot"
                ) : (
                  <span className={`presence ${presenceClass(isOnline, dnd)}`}>
                    {presenceLabel(isOnline, dnd)}
                  </span>
                )}
              </span>
            </div>
          </ProfileLink>
          {profile.bio && (
            <p className="user-card-bio">
              <BioText bio={profile.bio} />
            </p>
          )}
          {member && (
            <div className="user-card-meta">
              <div className="user-card-badges">
                <span className="badge">{roleLabel(member.role)}</span>
                {member.instanceAdmin && (
                  <span className="badge" title="Operates this server">
                    server admin
                  </span>
                )}
              </div>
              {member.joinedAt && (
                <p className="muted small">
                  Joined this space{" "}
                  {timestampDate(member.joinedAt).toLocaleDateString()}
                </p>
              )}
            </div>
          )}
          <div className="user-card-actions">
            {!isSelf && spaceId && !bot && !profile.deactivated && (
              <button
                type="button"
                className="primary message-button"
                onClick={message}
              >
                <ChatBubbleIcon />
                Message
              </button>
            )}
            {!isSelf && !profile.deleted && (
              <ProfileLink
                spaceId={spaceId}
                userId={userId}
                self={false}
                className="view-profile-button"
                onClick={onClose}
              >
                View profile
              </ProfileLink>
            )}
            {isSelf && spaceId && (
              <button
                type="button"
                className="message-button notes-button"
                onClick={message}
              >
                <ChatBubbleIcon />
                Message
              </button>
            )}
            {isSelf && (
              <button
                type="button"
                className="primary message-button edit-profile-button"
                onClick={() => {
                  onClose();
                  // Straight to the fields, not the page that shows them.
                  navigate({ to: "/profile", search: { edit: true } });
                }}
              >
                <PencilIcon />
                Edit profile
              </button>
            )}
            <DotsMenu label={`More actions for ${name}`} items={items} />
          </div>
        </>
      )}
    </div>
  );
}
