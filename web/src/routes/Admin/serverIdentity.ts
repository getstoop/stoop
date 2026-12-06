import { CONTACT_NOT_REMOVED } from "../../api/instanceContact";

// The Identity card's logic that does not render: what a Save sends, and
// the wait for an uploaded icon to become the server's.

export const MAX_NAME_LENGTH = 100;

// Mirrors the server's cap (internal/instance/instance_description.go).
export const MAX_DESCRIPTION_LENGTH = 160;

type IdentityField = "instanceName" | "instanceDescription" | "instanceContact";

export type IdentitySave =
  | {
      request: {
        instanceName?: string;
        instanceDescription?: string;
        instanceContact?: string;
      };
    }
  | { field: IdentityField; message: string };

// What Save sends for the drafts; null is a field nobody edited.
// savedContact is the contact the server holds, "" when it has none.
export function identitySave(
  nameDraft: string | null,
  descriptionDraft: string | null,
  contactDraft: string | null = null,
  savedContact = "",
): IdentitySave {
  const name = nameDraft?.trim();
  if (name === "") {
    return { field: "instanceName", message: "Enter a server name." };
  }
  if (
    descriptionDraft !== null &&
    descriptionLength(descriptionDraft) > MAX_DESCRIPTION_LENGTH
  ) {
    return {
      field: "instanceDescription",
      message: `The description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`,
    };
  }
  const contact = contactDraft?.trim();
  if (contact === "" && savedContact !== "") {
    return { field: "instanceContact", message: CONTACT_NOT_REMOVED };
  }
  return {
    request: {
      ...(name !== undefined && { instanceName: name }),
      ...(descriptionDraft !== null && {
        instanceDescription: descriptionDraft,
      }),
      // An empty contact where there was none is nothing to save.
      ...(contact && { instanceContact: contact }),
    },
  };
}

// Whether the contact field holds something Save would change.
export function contactChanged(
  contactDraft: string | null,
  savedContact: string | undefined,
): boolean {
  return contactDraft !== null && contactDraft.trim() !== (savedContact ?? "");
}

// The description as the server will keep it: one line, single spaces.
export function oneLine(text: string): string {
  return text.trim().split(/\s+/).join(" ");
}

// How long the server will find the description: characters, not UTF-16
// units, of the one line it keeps.
export function descriptionLength(text: string): number {
  return [...oneLine(text)].length;
}

// A second, cut short when the signal aborts.
const second = (signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", done);
      resolve();
    };
    const timer = setTimeout(done, 1000);
    signal?.addEventListener("abort", done);
  });

// An upload answers with a file id before the server has re-encoded the
// image; the status names that id once it has, and never if it could not.
// Reads the status until it does: false after `tries` reads, or once the
// signal aborts. A read that fails is one that has not seen it yet.
export async function waitForInstanceIcon(
  fileId: string,
  readStatus: (signal?: AbortSignal) => Promise<{ instanceIconFileId: string }>,
  {
    tries = 20,
    wait = second,
    signal,
  }: {
    tries?: number;
    wait?: (signal?: AbortSignal) => Promise<void>;
    signal?: AbortSignal;
  } = {},
): Promise<boolean> {
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt > 0) await wait(signal);
    if (signal?.aborted) return false;
    try {
      const status = await readStatus(signal);
      if (status.instanceIconFileId === fileId) return true;
    } catch {
      // Not yet.
    }
  }
  return false;
}
