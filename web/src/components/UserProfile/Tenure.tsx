import type { Timestamp } from "@bufbuild/protobuf/wkt";
import { timestampDate } from "@bufbuild/protobuf/wkt";
import { sinceLine } from "../../core/botAccess";
import { tenureLabel } from "../../core/tenure";

// How long someone has been on the server: the duration, and the date
// under it. Nothing for an account with no date to show (a deleted one).
export function Tenure({
  createdAt,
  bot = false,
  by,
}: {
  createdAt: Timestamp | undefined;
  bot?: boolean;
  // Who added a bot, for those who may know.
  by?: string;
}) {
  if (!createdAt) return null;
  const created = timestampDate(createdAt);
  return (
    <section className="user-profile-section">
      <h2 className="eyebrow">On this server</h2>
      <p className="user-profile-tenure">{tenureLabel(created)}</p>
      <p className="muted small">
        {sinceLine(
          bot,
          created.toLocaleDateString(undefined, { dateStyle: "long" }),
          by,
        )}
      </p>
    </section>
  );
}
