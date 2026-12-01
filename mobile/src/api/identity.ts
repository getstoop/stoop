import { instanceClient } from "./clients";

// How a server presents itself, from its public status
// (GetInstanceStatus), which needs no session: its name, the id of its
// icon ("" when it has none) and a line about it ("" when it has none).
// A server from before either was added answers "" for both.
export type ServerIdentity = { name: string; iconFileId: string; description: string };

const TIMEOUT_MS = 10000;

// The most a description holds, as the server keeps it
// (internal/instance/instance_description.go).
export const MAX_DESCRIPTION = 160;

// The identity in a status. A server with no name goes by its host, as
// it does wherever the app names one. The status is read before anyone
// has signed in, from an address someone typed, so what it says is held
// to what a Stoop server would send: an icon id that is no file id is no
// icon, and the description is one line of at most MAX_DESCRIPTION
// characters. Every screen and the saved list get these.
export function identityOf(
  origin: string,
  status: { instanceName: string; instanceIconFileId: string; instanceDescription: string },
): ServerIdentity {
  return {
    name: status.instanceName || new URL(origin).host,
    iconFileId: isFileId(status.instanceIconFileId) ? status.instanceIconFileId : "",
    description: oneLine(status.instanceDescription),
  };
}

// A file's id is a UUID, and nothing else goes into an address.
const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isFileId(id: string | undefined): id is string {
  return id !== undefined && FILE_ID.test(id);
}

// Runs of whitespace, line breaks among them, become one space, and the
// line stops at MAX_DESCRIPTION characters, counted as the server counts
// them (code points), so none is cut in half.
function oneLine(text: string): string {
  return Array.from(text.replace(/\s+/g, " ").trim()).slice(0, MAX_DESCRIPTION).join("").trimEnd();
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
// until the saved server is refreshed (servers/refreshIdentity). Null
// for anything that is not a file's id: no icon.
export function serverIconSource(origin: string, iconFileId: string | undefined): { uri: string } | null {
  return isFileId(iconFileId) ? { uri: `${origin}/files/${iconFileId}` } : null;
}
