import { Modal } from "../Modal";
import { OneTimeSecret } from "../OneTimeSecret";
import { TokenReady, type TokenSummary } from "./TokenReady";

export type Secret =
  | { kind: "hook"; name: string; url: string }
  | { kind: "signing"; name: string; secret: string }
  | ({ kind: "token"; botName: string } & TokenSummary);

// The only time a hook URL, signing secret or bot token is shown: Stoop
// keeps a hash or the raw signing secret, and a fingerprint for lists.
export function SecretModal({
  secret,
  onClose,
}: {
  secret: Secret;
  onClose: () => void;
}) {
  const title =
    secret.kind === "signing"
      ? `Signing secret for “${secret.name}”`
      : `“${secret.name}” is ready`;

  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={
        <button type="button" className="primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="modal-body token-form">
        {secret.kind === "token" ? (
          <TokenReady
            token={secret}
            hint={`Give this to the tool that acts as ${secret.botName} in ${secret.spaceName}.`}
          />
        ) : secret.kind === "hook" ? (
          <>
            <OneTimeSecret
              value={secret.url}
              hint="Paste this URL into the tool that should post here. Anyone with it can post into this channel, so treat it like a password."
            />
            <div className="readout">
              Try it
              <pre className="token-example">{`curl -d 'disk is full' ${secret.url}`}</pre>
            </div>
          </>
        ) : (
          <>
            <OneTimeSecret
              value={secret.secret}
              hint="Your receiver checks each delivery's Stoop-Signature with this."
            />
            <div className="readout">
              Verifying it
              <pre className="token-example">
                {`import hmac, hashlib, time\nt, v1 = (p.split("=")[1] for p in headers["Stoop-Signature"].split(","))\nmine = hmac.new(secret, f"{t}.".encode() + body, hashlib.sha256).hexdigest()\nassert hmac.compare_digest(mine, v1) and time.time() - int(t) < 300`}
              </pre>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
