import type { Attachment } from "@stoop/gen/stoop/chat/v1/message_pb";
import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import { downloadAttachment } from "../../api/downloads";
import { addToPhotos, mayAddPhotos } from "../../api/photoLibrary";
import { SAVE_ENDED, type SaveState } from "./words";

// How long "Saved" stays.
const SAVED_MS = 2000;

// A picture or video added to the phone's photo library: leave to add is
// asked first, so a refusal doesn't wait on a download, then the
// original is downloaded as Share's is (api/downloads) and added. One at
// a time. How it ended is said aloud to a screen reader. "Saved" goes on
// its own, or at once with `clearSaved`; a failure stays until the next
// save, as Share's does. A save goes on when the caller has gone, and
// says nothing then.
export function useSaveFile(origin: string, token: string) {
  const [saving, setSaving] = useState<{ fileId: string; state: SaveState }>({ fileId: "", state: "idle" });
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const clearSaved = useCallback(
    () => setSaving((was) => (was.state === "saved" ? { fileId: "", state: "idle" } : was)),
    [],
  );
  useEffect(() => {
    if (saving.state !== "saved") return;
    const timer = setTimeout(clearSaved, SAVED_MS);
    return () => clearTimeout(timer);
  }, [saving, clearSaved]);

  const save = async (attachment: Attachment) => {
    if (saving.state === "going") return;
    const { fileId } = attachment;
    setSaving({ fileId, state: "going" });
    const state = await saveFile(origin, token, attachment);
    if (!mounted.current) return;
    setSaving({ fileId, state });
    AccessibilityInfo.announceForAccessibility(SAVE_ENDED[state]);
  };
  return { saving, save, clearSaved };
}

async function saveFile(
  origin: string,
  token: string,
  attachment: Attachment,
): Promise<"saved" | "failed" | "refused"> {
  try {
    if (!(await mayAddPhotos())) return "refused";
    const uri = await downloadAttachment(origin, token, attachment, () => {});
    await addToPhotos(uri, attachment.contentType);
    return "saved";
  } catch {
    return "failed";
  }
}
