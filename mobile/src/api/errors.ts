import { Code, ConnectError } from "@connectrpc/connect";
import { FieldViolationSchema } from "@stoop/gen/stoop/common/v1/field_violation_pb";

// The message worth showing a person, as web's api/errors.ts words it:
// the server's own words for a Connect error, and whatever the runtime
// said for anything else (a timeout, no network).
export function errorText(err: unknown): string {
  if (err instanceof ConnectError) return err.rawMessage;
  return err instanceof Error ? err.message : String(err);
}

// The request field a refusal is about, when the server named one
// (docs/architecture/contracts.md → Errors), spelled as the generated
// request type spells it, as web's api/errors.ts.
export function fieldOf(err: unknown): string | null {
  if (!(err instanceof ConnectError)) return null;
  const [violation] = err.findDetails(FieldViolationSchema);
  return violation?.field ? violation.field.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase()) : null;
}

// The server couldn't answer, rather than answered no: its words for that
// are the transport's, which say nothing to a person.
export function unreached(err: unknown): boolean {
  if (!(err instanceof ConnectError)) return true;
  return [Code.Unknown, Code.Unavailable, Code.DeadlineExceeded, Code.Internal].includes(err.code);
}

// The server's own Unavailable, with its words (mail is down, sign-in can't be checked), rather
// than one the transport made up for no answer, or a proxy's "HTTP 503".
export function saidByServer(err: unknown): boolean {
  return (
    err instanceof ConnectError &&
    err.code === Code.Unavailable &&
    err.rawMessage !== "" &&
    !/^HTTP \d+$/.test(err.rawMessage)
  );
}
