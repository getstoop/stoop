import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { errorText } from "../../api/errors";
import { useSharedSpaces, useUserProfile } from "../../api/queries";
import { presenceClass, presenceLabel } from "../../core/presence";
import { tenureLabel } from "../../core/tenure";
import { useUserActions } from "../../hooks/useUserActions";
import { useConnectionStore } from "../../stores/connection";
import { Avatar } from "../Avatar";
import { BotMark } from "../BotMark";
import { DeletedMark } from "../DeletedMark";
import { DotsMenu } from "../DotsMenu";
import { ChatBubbleIcon } from "../Icons";
import { SharedSpaces } from "./SharedSpaces";

// One person's profile page: the face and names large, what they say
// about themselves, how long they have been on the server, and the
// spaces the reader shares with them. Who they are comes from
// GetUserProfile, as on the card (components/UserCard.tsx), and the
// actions are the card's own (hooks/useUserActions.ts). An account its
// owner deleted keeps its name and nothing else.
export function UserProfile({
  spaceId,
  userId,
}: {
  // The space the page was opened from; "" outside one.
  spaceId: string;
  userId: string;
}) {
  const { data: profile, error, isLoading } = useUserProfile(userId);
  const shared = useSharedSpaces(userId);
  const isOnline = useConnectionStore((s) => s.online.has(userId));
  const dnd = useConnectionStore((s) => s.dnd[userId]);
  const { bot, name, message, items } = useUserActions({
    spaceId,
    userId,
    profile,
  });

  if (isLoading) return <p className="muted">Loading…</p>;
  if (error || !profile) {
    const missing = !error || ConnectError.from(error).code === Code.NotFound;
    return (
      <p className={missing ? "muted" : "error"} role="alert">
        {missing ? "There is no one at this address." : errorText(error)}
      </p>
    );
  }

  const shownName = profile.displayName || profile.username;
  const created = profile.createdAt && timestampDate(profile.createdAt);
  // Operating the server is told through a membership, as on the card.
  const serverAdmin = shared.some((row) => row.member.instanceAdmin);

  return (
    <article className="user-profile" aria-label={`${shownName}'s profile`}>
      <header className="user-profile-header">
        <Avatar
          name={shownName}
          fileId={profile.avatarFileId}
          kind={profile.kind}
          size="xlarge"
        />
        <div className="user-profile-identity">
          <div className="user-profile-names">
            <h1>
              {shownName}
              <BotMark kind={profile.kind} />
              <DeletedMark deleted={profile.deleted} />
            </h1>
            {profile.pronouns && (
              <span className="muted">{profile.pronouns}</span>
            )}
          </div>
          <p className="user-profile-handle muted">
            <span>@{profile.username}</span>
            {!profile.deleted && (
              <>
                <span aria-hidden="true">·</span>
                {bot ? (
                  <span>bot</span>
                ) : (
                  <span className={`presence ${presenceClass(isOnline, dnd)}`}>
                    {presenceLabel(isOnline, dnd)}
                  </span>
                )}
              </>
            )}
            {serverAdmin && (
              <span className="badge" title="Operates this server">
                server admin
              </span>
            )}
          </p>
          {!profile.deleted && (
            <div className="user-profile-actions">
              {!bot && (
                <button
                  type="button"
                  className="primary message-button"
                  onClick={message}
                >
                  <ChatBubbleIcon />
                  Message
                </button>
              )}
              <DotsMenu label={`More actions for ${name}`} items={items} />
            </div>
          )}
        </div>
      </header>
      {profile.bio && (
        <section className="user-profile-section">
          <h2 className="eyebrow">About</h2>
          <p className="user-profile-bio">{profile.bio}</p>
        </section>
      )}
      {created && (
        <section className="user-profile-section">
          <h2 className="eyebrow">On this server</h2>
          <p className="user-profile-tenure">{tenureLabel(created)}</p>
          <p className="muted small">
            {bot ? "Added" : "Member since"}{" "}
            {created.toLocaleDateString(undefined, { dateStyle: "long" })}
          </p>
        </section>
      )}
      {!profile.deleted && <SharedSpaces rows={shared} />}
    </article>
  );
}
