import { serverOrigin } from "../../api/origin";
import { OneTimeSecret } from "../OneTimeSecret";

export type TokenSummary = {
  name: string;
  secret: string;
  spaceName: string;
  // What it may do, in words: "Read messages, Post messages".
  may: string;
};

// A bot token, shown the one time it is: the secret, what it is (its
// name, its space, what it may do), that it can't be changed, and how to
// try it.
export function TokenReady({
  token,
  hint,
}: {
  token: TokenSummary;
  hint: string;
}) {
  const origin = serverOrigin() || window.location.origin;
  return (
    <>
      <OneTimeSecret value={token.secret} hint={hint} />
      <dl className="token-summary">
        <dt className="muted">Name</dt>
        <dd>{token.name}</dd>
        <dt className="muted">Space</dt>
        <dd>{token.spaceName}</dd>
        <dt className="muted">It may</dt>
        <dd>{token.may}</dd>
      </dl>
      <p className="hint">
        A token can't be changed. To change what the bot may do, make a new
        token, then revoke this one.
      </p>
      <div className="readout">
        Try it
        <pre className="token-example">
          {`curl -X POST ${origin}/stoop.chat.v1.ChatService/ListSpaces \\\n  -H "Authorization: Bearer $STOOP_TOKEN" \\\n  -H "Content-Type: application/json" -d '{}'`}
        </pre>
      </div>
    </>
  );
}
