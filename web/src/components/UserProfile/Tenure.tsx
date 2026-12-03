import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { tenureLabel } from "../../core/tenure";

// How long someone has been on the server: the duration, and the date
// under it. Nothing for an account with no date to show (a deleted one).
export function Tenure({
  createdAt,
  bot = false,
}: {
  createdAt: Timestamp | undefined;
  bot?: boolean;
}) {
  if (!createdAt) return null;
  const created = timestampDate(createdAt);
  return (
    <section className="user-profile-section">
      <h2 className="eyebrow">On this server</h2>
      <p className="user-profile-tenure">{tenureLabel(created)}</p>
      <p className="muted small">
        {bot ? "Added" : "Member since"}{" "}
        {created.toLocaleDateString(undefined, { dateStyle: "long" })}
      </p>
    </section>
  );
}
