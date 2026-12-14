import { timestampDate } from "@bufbuild/protobuf/wkt";
import { roleLabel } from "../../core/permissions";
import type { SharedSpace } from "../../core/profile";
import type { BotSpaceAccess } from "../../gen/stoop/integrations/v1/bot_pb";
import { SpaceIcon } from "../SpaceIcon";
import { BotAccess } from "./BotAccess";

// The spaces the reader and this person are both in: what they are in
// each, and since when; on the reader's own page, every space they are
// in. Nothing at all when there are none. For a bot, a space the reader
// oversees also says what the bot may do there (access).
export function SharedSpaces({
  heading,
  rows,
  access,
}: {
  heading: string;
  rows: SharedSpace[];
  access?: BotSpaceAccess[];
}) {
  if (rows.length === 0) return null;
  return (
    <section className="user-profile-section">
      <h2 className="eyebrow">{heading}</h2>
      <ul className="user-profile-spaces">
        {rows.map(({ space, member }) => (
          <li key={space.id} className="user-profile-space">
            <span className="user-profile-space-icon" aria-hidden="true">
              <SpaceIcon name={space.name} fileId={space.iconFileId} />
            </span>
            <strong>{space.name}</strong>
            <span className="badge">
              {roleLabel(member.role).toLowerCase()}
            </span>
            {member.joinedAt && (
              <span className="user-profile-joined muted small">
                Joined{" "}
                {timestampDate(member.joinedAt).toLocaleDateString(undefined, {
                  dateStyle: "long",
                })}
              </span>
            )}
            {access
              ?.filter((entry) => entry.spaceId === space.id)
              .map((entry) => (
                <BotAccess
                  key={entry.spaceId}
                  access={entry}
                  spaceName={space.name}
                />
              ))}
          </li>
        ))}
      </ul>
    </section>
  );
}
