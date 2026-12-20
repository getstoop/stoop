import { timestampDate } from "@bufbuild/protobuf/wkt";
import { Code, ConnectError } from "@connectrpc/connect";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { errorText } from "../../api/errors";
import { botState } from "../../api/integrations";
import {
  useBotAccess,
  useMyPermissions,
  useSharedSpaces,
  useUserProfile,
} from "../../api/queries";
import { botStateNotice } from "../../core/botAccess";
import { lastActivePhrase } from "../../core/lastActive";
import { presenceClass, presenceLabel } from "../../core/presence";
import { Permission } from "../../gen/stoop/access/v1/access_pb";
import { useUserActions } from "../../hooks/useUserActions";
import { useConnectionStore } from "../../stores/connection";
import { Avatar } from "../Avatar";
import { Banner } from "../Banner";
import { BioText } from "../BioText";
import { BotMark } from "../BotMark";
import { DeletedMark } from "../DeletedMark";
import { DotsMenu } from "../DotsMenu";
import { AlertIcon, ChatBubbleIcon, PencilIcon } from "../Icons";
import { LocalTime } from "./LocalTime";
import { SharedSpaces } from "./SharedSpaces";
import { Tenure } from "./Tenure";

// One person's profile page: the face and names large, what they say
// about themselves, how long they have been on the server, and the
// spaces the reader shares with them. Who they are comes from
// GetUserProfile, as on the card (components/UserCard.tsx), and the
// actions are the card's own (hooks/useUserActions.ts). An account its
// owner deleted keeps its name and nothing else; a deactivated one has
// no Message, since nobody can start a conversation with it. `own` makes it the
// reader's own page, as others see it: Edit profile and Your notes take
// Message's place (routes/Profile/OwnProfile.tsx). A bot's page tells a
// space's admins and owner who made it, whether it runs and what it may
// do in each space they oversee (GetBotAccess); a server admin gets a way
// to its page in Server admin.
// presenceLabel is the lowercase accessible name of dots everywhere; this
// page writes it as a label.
function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function UserProfile({
  spaceId,
  userId,
  own,
}: {
  // The space the page was opened from; "" outside one.
  spaceId: string;
  userId: string;
  own?: {
    onEdit: () => void;
    // Back from the open fields: Edit profile takes the focus.
    focusEdit?: boolean;
    // The reader knows this of themselves without a membership to say it.
    serverAdmin: boolean;
  };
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
  const { data: access } = useBotAccess(userId, bot);
  const { data: permissions } = useMyPermissions();
  const managesBots = !!permissions?.includes(
    Permission.INSTANCE_INTEGRATIONS_MANAGE,
  );
  const navigate = useNavigate();

  const editButton = useRef<HTMLButtonElement>(null);
  const focusEdit = !!own?.focusEdit && !!profile;
  useEffect(() => {
    if (focusEdit) editButton.current?.focus();
  }, [focusEdit]);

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
  // Operating the server is told through a membership, as on the card.
  const serverAdmin =
    own?.serverAdmin || shared.some((row) => row.member.instanceAdmin);

  const state = access ? botState(access) : "active";
  const creator = access?.creator;

  return (
    <article className="user-profile" aria-label={`${shownName}'s profile`}>
      {state === "stopped" && (
        <Banner tone="warn" icon={<AlertIcon />}>
          {botStateNotice(state, shownName)}
        </Banner>
      )}
      {state === "deactivated" && (
        <Banner icon={<AlertIcon />}>{botStateNotice(state, shownName)}</Banner>
      )}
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
                  <span className="user-profile-presence">
                    <span
                      className={`online-dot ${presenceClass(isOnline, dnd)}`}
                      aria-hidden="true"
                    />
                    {!isOnline && profile.lastActiveAt
                      ? `Active ${lastActivePhrase(timestampDate(profile.lastActiveAt))}`
                      : sentenceCase(presenceLabel(isOnline, dnd))}
                  </span>
                )}
                {!bot && <LocalTime timeZone={profile.timeZone} />}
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
              {own && (
                <button
                  type="button"
                  ref={editButton}
                  className="primary message-button edit-profile-button"
                  onClick={own.onEdit}
                >
                  <PencilIcon />
                  Edit profile
                </button>
              )}
              {own && (
                <button
                  type="button"
                  className="message-button notes-button"
                  onClick={message}
                >
                  <ChatBubbleIcon />
                  Your notes
                </button>
              )}
              {!own && !bot && !profile.deactivated && (
                <button
                  type="button"
                  className="primary message-button"
                  onClick={message}
                >
                  <ChatBubbleIcon />
                  Message
                </button>
              )}
              {bot && managesBots && (
                <button
                  type="button"
                  className="link"
                  onClick={() =>
                    navigate({
                      to: "/admin",
                      search: { tab: "integrations", bot: userId },
                    })
                  }
                >
                  Open in Server admin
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
          <p className="user-profile-bio">
            <BioText bio={profile.bio} />
          </p>
        </section>
      )}
      <Tenure
        createdAt={profile.createdAt}
        bot={bot}
        by={creator ? creator.displayName || creator.username : undefined}
      />
      {!profile.deleted && (
        <SharedSpaces
          heading={own ? "Your spaces" : "Spaces you share"}
          rows={shared}
          access={state === "deactivated" ? undefined : access?.spaces}
        />
      )}
    </article>
  );
}
