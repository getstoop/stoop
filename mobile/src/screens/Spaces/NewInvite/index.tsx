import type { InviteSettings } from "@stoop/core/inviteForm";
import type { Space } from "@stoop/gen/stoop/chat/v1/space_pb";
import { useState } from "react";
import { Keyboard } from "react-native";
import { createInvite, inviteOrigin } from "../../../api/invites";
import { sessionToken } from "../../../api/servers";
import { inviteLink } from "../../../api/shareLinks";
import Sheet from "../../../components/Sheet";
import type { SavedServer } from "../../../servers";
import InviteFields from "./InviteFields";
import { inviteRefusal } from "./inviteFormRules";
import InviteReady from "./InviteReady";

// New invite, from Invite people under a space's name, as web's
// NewInviteModal: every setting in view (InviteFields) before Create
// invite makes one, then its link to share or copy (InviteReady). Mobile
// has no list of invites to find the link in again, so from Create until
// Done nothing but Done, or a refusal, lets the sheet go.
export default function NewInvite({
  server,
  space,
  onClose,
}: {
  server: SavedServer;
  space: Space;
  onClose: () => void;
}) {
  const [creating, setCreating] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);

  const create = async (settings: InviteSettings) => {
    Keyboard.dismiss();
    setCreating(true);
    setFailure(null);
    try {
      const token = await sessionToken(server.id);
      if (!token) throw new Error("Not signed in");
      // Asked alongside, so the link does not wait on it after the invite.
      const [code, origin] = await Promise.all([
        createInvite(server.origin, token, { spaceId: space.id, ...settings }),
        inviteOrigin(server.origin),
      ]);
      setLink(inviteLink(origin, code, space.name));
    } catch (err) {
      setFailure(inviteRefusal(err, server));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Sheet
      label={link ? "Invite ready" : "New invite"}
      closeTestID="new-invite-close"
      locked={creating || link !== null}
      onClose={onClose}
    >
      {(sheet) =>
        link ? (
          <InviteReady link={link} onDone={sheet.dismiss} />
        ) : (
          <InviteFields
            spaceName={space.name}
            creating={creating}
            failure={failure}
            sheet={sheet}
            onChange={() => setFailure(null)}
            onCreate={create}
          />
        )
      }
    </Sheet>
  );
}
