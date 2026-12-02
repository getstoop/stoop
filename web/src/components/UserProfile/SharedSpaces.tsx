import { timestampDate } from "@bufbuild/protobuf/wkt";
import { roleLabel } from "../../core/permissions";
import type { SharedSpace } from "../../core/profile";
import { SpaceIcon } from "../SpaceIcon";

// The spaces the reader and this person are both in: what they are in
// each, and since when; on the reader's own page, every space they are
// in. Nothing at all when there are none.
export function SharedSpaces({
  heading,
  rows,
}: {
  heading: string;
  rows: SharedSpace[];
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
