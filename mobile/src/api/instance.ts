import { DEFAULT_MAX_ATTACHMENT_BYTES } from "@stoop/core/attachments";
import { serverOrigins } from "@stoop/core/shareLinks";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { instanceClient } from "./clients";

const TIMEOUT_MS = 10000;

export type ServerStatus = {
  // The cap on one file (max_upload_bytes), so a file over it fails
  // before uploading: the server's default until it answers, or if it
  // doesn't; the server enforces the cap either way.
  maxUploadBytes: number;
  // The most one part of a chunked upload may carry (upload_part_bytes),
  // once the server has answered, so a file picked before then still
  // takes the right path. 0 from a server that has no chunked uploads,
  // or one that did not answer: every file then goes as the single
  // request (api/files uploadAttachment).
  uploadPartBytes: () => Promise<number>;
  // The origins a link to this server carries: the address the phone was
  // given, and the public one (public_url) once known (core/shareLinks
  // serverOrigins), for telling a link to one of its messages.
  origins: string[];
};

// What a screen of messages needs of GetInstanceStatus, read as it opens.
export function useServerStatus(origin: string): ServerStatus {
  const [cap, setCap] = useState(DEFAULT_MAX_ATTACHMENT_BYTES);
  const partBytes = useRef<Promise<number>>(Promise.resolve(0));
  const [publicUrl, setPublicUrl] = useState("");
  useEffect(() => {
    let live = true;
    const asked = instanceClient(origin).getInstanceStatus({}, { timeoutMs: TIMEOUT_MS });
    // Absent from an older server's answer, which reads as 0.
    partBytes.current = asked.then(
      (status) => Math.max(0, Number(status.uploadPartBytes)),
      () => 0,
    );
    asked
      .then((status) => {
        if (!live) return;
        const bytes = Number(status.maxUploadBytes);
        if (bytes > 0) setCap(bytes);
        setPublicUrl(status.publicUrl);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [origin]);
  const origins = useMemo(() => serverOrigins(origin.replace(/\/+$/, ""), publicUrl), [origin, publicUrl]);
  const uploadPartBytes = useCallback(() => partBytes.current, []);
  return { maxUploadBytes: cap, uploadPartBytes, origins };
}
