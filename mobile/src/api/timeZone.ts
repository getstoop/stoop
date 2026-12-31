import { authClient } from "./clients";
import { sessionToken } from "./servers";

const TIMEOUT_MS = 10000;

// Tells one server the zone this phone is in (ReportTimeZone). The zone
// belongs to the account, and the latest report from any device wins.
// Rejects when signed out there, the server can't be reached, or it does
// not know the zone.
export async function sendTimeZone(serverId: string, origin: string, timeZone: string): Promise<void> {
  const token = await sessionToken(serverId);
  if (!token) throw new Error("Signed out.");
  await authClient(origin, token).reportTimeZone({ timeZone }, { timeoutMs: TIMEOUT_MS });
}
