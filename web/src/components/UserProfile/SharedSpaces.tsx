import { timestampDate } from "@bufbuild/protobuf/wkt";
import { roleLabel } from "../../core/permissions";
import type { SharedSpace } from "../../core/profile";
import { SpaceIcon } from "../SpaceIcon";

// The spaces the reader and this person are both in: what they are in
// each, and since when. Nothing at all when they share none.
export function SharedSpaces({ rows }: { rows: SharedSpace[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="user-profile-section">
      <h2 className="eyebrow">Spaces you share</h2>
      <ul className="user-profile-spaces">
        {rows.map(({ space, member }) => (
          <li key={space.id} className="user-profile-space">
            <span className="user-profile-space-icon" aria-hidden="true">
              <SpaceIcon name={space.name} fileId={space.iconFileId} />
            </span>
            <strong>{space.name}</strong>
            <span className="badge">{roleLabel(member.role)}</span>
            {member.joinedAt && (
              <span className="user-profile-joined muted small">
                Joined{" "}
                {timestampDate(member.joinedAt).toLocaleDateString(undefined, {
                  dateStyle: "long",
                })}
              </span>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
