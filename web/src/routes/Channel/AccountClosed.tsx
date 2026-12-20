import { LockIcon } from "../../components/Icons";
import { dmClosedNotice } from "../../core/dms";
import type { MessageAuthor } from "../../gen/stoop/chat/v1/message_pb";

// Where the composer would be in a one-to-one conversation with someone
// who deleted their account or whose account an admin deactivated
// (dmClosedOther): nobody is there to read a new message.
export function AccountClosed({ other }: { other: MessageAuthor }) {
  const { why, rest } = dmClosedNotice(other);
  return (
    <div className="posting-closed">
      <LockIcon />
      <p>
        <strong>{why}</strong> {rest}
      </p>
    </div>
  );
}
