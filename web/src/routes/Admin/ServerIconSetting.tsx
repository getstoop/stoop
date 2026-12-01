import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { instanceClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import { filesClient } from "../../api/files";
import { instanceStatusQuery, useInstanceStatus } from "../../api/queries";
import { serverInitial } from "../../api/serverIcon";
import { imageStyle } from "../../components/Avatar";
import { ImagePicker } from "../../components/ImagePicker";
import { confirm } from "../../stores/dialogs";
import { waitForInstanceIcon } from "./serverIdentity";

const NOT_YET =
  "The new icon has not appeared yet. Reload in a moment, or try a different image.";

// The icon row of Identity: the preview, then Upload or Change and
// Remove. Both apply at once; neither is part of the card's Save.
export function ServerIconSetting() {
  const queryClient = useQueryClient();
  const { data: status } = useInstanceStatus();
  const [uploading, setUploading] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const control = useRef<HTMLDivElement>(null);
  const refocus = useRef(false);
  const waiting = useRef<AbortController | null>(null);

  // Leaving the tab ends a wait for an uploaded icon.
  useEffect(() => () => waiting.current?.abort(), []);

  const iconId = status?.instanceIconFileId ?? "";
  const initial = serverInitial(status?.instanceName ?? "");

  // A new icon id draws the buttons afresh, which drops focus from the one
  // just used; it goes to the first of the new ones unless the person has
  // already moved on.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the icon changes
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    if (document.activeElement && document.activeElement !== document.body) {
      return;
    }
    control.current?.querySelector("button")?.focus();
  }, [iconId]);

  const upload = async (bytes: Uint8Array) => {
    setRemoveError(null);
    setUploading(true);
    const wait = new AbortController();
    waiting.current = wait;
    try {
      const { fileId } = await filesClient.uploadInstanceIcon({ data: bytes });
      let applied = false;
      try {
        // Each read is given up on after a few seconds, so a stalled one
        // cannot hold the buttons.
        applied = await waitForInstanceIcon(
          fileId,
          (signal) =>
            instanceClient.getInstanceStatus({}, { signal, timeoutMs: 4000 }),
          { signal: wait.signal },
        );
        refocus.current = applied;
      } finally {
        // A refetch, not a write of what the wait read: whatever the
        // server says last is what shows. Not waited for.
        void queryClient.invalidateQueries({
          queryKey: instanceStatusQuery.queryKey,
        });
      }
      if (!applied && !wait.signal.aborted) throw new Error(NOT_YET);
    } finally {
      setUploading(false);
    }
  };

  const remove = async () => {
    const sure = await confirm({
      title: "Remove the server icon?",
      body: initial
        ? `Everyone goes back to seeing the letter ${initial}.`
        : undefined,
      action: "Remove",
      danger: true,
    });
    if (!sure) return;
    setRemoveError(null);
    setRemoving(true);
    try {
      await filesClient.removeInstanceIcon({});
      refocus.current = true;
      await queryClient.invalidateQueries({
        queryKey: instanceStatusQuery.queryKey,
      });
    } catch (err) {
      refocus.current = false;
      setRemoveError(errorText(err));
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="setting-row icon-setting server-icon-setting">
      <div className="icon-setting-text">
        {iconId ? (
          <span
            className={`server-icon-preview ${uploading ? "busy" : ""}`}
            style={imageStyle(iconId)}
            data-file-id={iconId}
            role="img"
            aria-label="Current icon"
          />
        ) : (
          <span
            className={`server-icon-preview ${uploading ? "busy" : ""}`}
            aria-hidden="true"
          >
            {initial}
          </span>
        )}
        <div className="setting-text">
          <strong>Icon</strong>
          <div className="hint">
            Beside the name wherever this server is listed: the browser tab and
            the desktop and mobile apps. PNG, JPEG, GIF or WebP up to 2 MB,
            cropped to a square. Applies as soon as it uploads.
          </div>
        </div>
      </div>
      <div className="setting-control" ref={control}>
        {/* Keyed so a refusal about the last icon goes with it. */}
        <ImagePicker
          key={iconId}
          label={iconId ? "Change icon" : "Upload icon"}
          onPick={upload}
          disabled={removing}
        >
          {iconId && (
            <button
              type="button"
              className="chip"
              onClick={remove}
              disabled={uploading || removing}
            >
              Remove
            </button>
          )}
        </ImagePicker>
        {removeError && (
          <p className="error" role="alert">
            {removeError}
          </p>
        )}
      </div>
    </div>
  );
}
