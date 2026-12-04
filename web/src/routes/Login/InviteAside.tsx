import { errorText } from "../../api/errors";
import { Nameplate } from "../../components/FrontDoor";
import type { InvitePreview } from "../../gen/stoop/chat/v1/invite_pb";
import { InviteHero } from "./InviteHero";

// The invite landing's left pane: the nameplate without the server's
// description, then what the invite is for. The card names the space, so
// the line above it only has to say what kind of thing this is.
export function InviteAside({
  preview,
  error,
  code,
}: {
  preview: InvitePreview | null | undefined;
  error: Error | null;
  code: string;
}) {
  return (
    <Nameplate description={false}>
      <div className="front-door-invite">
        {error ? (
          <p className="error" role="alert">
            {errorText(error)}
          </p>
        ) : (
          <>
            <p className="muted">
              You've been invited to a space on someone's stoop.
            </p>
            {preview && <InviteHero preview={preview} code={code} />}
          </>
        )}
      </div>
    </Nameplate>
  );
}
