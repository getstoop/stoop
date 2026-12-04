import { SpaceIcon } from "../../components/SpaceIcon";
import { roleLabel } from "../../core/permissions";
import type { InvitePreview } from "../../gen/stoop/chat/v1/invite_pb";

// What the code is an invitation to, from the server rather than the
// link: the space's face, its size, and the role redeeming it grants
// (member, unless an older invite still grants admin).
export function InviteHero({
  preview,
  code,
}: {
  preview: InvitePreview;
  code: string;
}) {
  return (
    <div className="invite-hero">
      <header className="invite-hero-head">
        <span className="space-pill static" aria-hidden="true">
          <SpaceIcon
            name={preview.spaceName}
            fileId={preview.spaceIconFileId}
            inviteCode={code}
          />
        </span>
        <div>
          <strong>{preview.spaceName}</strong>
          <p className="muted small">
            {preview.memberCount} member{preview.memberCount === 1 ? "" : "s"} ·
            you'll join as {roleLabel(preview.role)}
          </p>
        </div>
      </header>
      {preview.spaceDescription && (
        <p className="muted small">{preview.spaceDescription}</p>
      )}
    </div>
  );
}
