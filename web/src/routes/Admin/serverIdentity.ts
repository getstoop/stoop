// The Identity card's logic that does not render: what a Save sends, and
// the wait for an uploaded icon to become the server's.

export const MAX_NAME_LENGTH = 100;

// Mirrors the server's cap (internal/instance/instance_description.go).
export const MAX_DESCRIPTION_LENGTH = 160;

export type IdentitySave =
  | { request: { instanceName?: string; instanceDescription?: string } }
  | { field: "instanceName"; message: string };

// What Save sends for the two drafts; null is a field nobody edited.
export function identitySave(
  nameDraft: string | null,
  descriptionDraft: string | null,
): IdentitySave {
  const name = nameDraft?.trim();
  if (name === "") {
    return { field: "instanceName", message: "Enter a server name." };
  }
  return {
    request: {
      ...(name !== undefined && { instanceName: name }),
      ...(descriptionDraft !== null && {
        instanceDescription: descriptionDraft,
      }),
    },
  };
}

// The description as the server will keep it: one line, single spaces.
export function oneLine(text: string): string {
  return text.trim().split(/\s+/).join(" ");
}

// The letter that stands in for a server with no icon.
export function serverInitial(name: string): string {
  const [first] = name.trim();
  return first?.toUpperCase() ?? "";
}

const second = () => new Promise<void>((resolve) => setTimeout(resolve, 1000));

// An upload answers with a file id before the server has re-encoded the
// image; the status names that id once it has, and never if it could not.
// Reads the status until it does, and gives up with null after `tries`.
export async function waitForInstanceIcon<
  Status extends { instanceIconFileId: string },
>(
  fileId: string,
  readStatus: () => Promise<Status>,
  { tries = 10, wait = second } = {},
): Promise<Status | null> {
  for (let attempt = 0; attempt < tries; attempt++) {
    if (attempt > 0) await wait();
    const status = await readStatus();
    if (status.instanceIconFileId === fileId) return status;
  }
  return null;
}
