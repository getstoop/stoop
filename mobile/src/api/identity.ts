import { instanceClient } from "./clients";

// How a server presents itself, from its public status
// (GetInstanceStatus), which needs no session: its name, the id of its
// icon ("" when it has none) and a line about it ("" when it has none).
// A server from before either was added answers "" for both.
export type ServerIdentity = { name: string; iconFileId: string; description: string };

const TIMEOUT_MS = 10000;

// The identity in a status. A server with no name goes by its host, as
// it does wherever the app names one.
export function identityOf(
  origin: string,
  status: { instanceName: string; instanceIconFileId: string; instanceDescription: string },
): ServerIdentity {
  return {
    name: status.instanceName || new URL(origin).host,
    iconFileId: status.instanceIconFileId,
    description: status.instanceDescription,
  };
}

// Asks the server. Rejects when it doesn't answer.
export async function serverIdentity(origin: string, signal?: AbortSignal): Promise<ServerIdentity> {
  return identityOf(origin, await instanceClient(origin).getInstanceStatus({}, { signal, timeoutMs: TIMEOUT_MS }));
}

// Where a server's icon is fetched from: a 512 px square PNG the server
// hands to anyone, signed in or not, so it carries no session (unlike
// api/files fileSource). A new icon has a new id, so an address never
// changes what it shows and expo-image's cache can keep it; an icon
// since replaced or removed is refused, and its tile shows the letter
// until the saved server is refreshed (servers/refreshIdentity).
export const serverIconSource = (origin: string, iconFileId: string) => ({
  uri: `${origin}/files/${iconFileId}`,
});
