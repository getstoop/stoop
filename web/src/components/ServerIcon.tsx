import { useState } from "react";
import { fileUrl } from "../api/files";
import {
  type IconLoad,
  serverIconParts,
  serverInitial,
} from "../api/serverIcon";

// The server's icon, or the first letter of its name when it has none,
// while the image loads and when it will not. Decorative: the name is
// always beside it. The kit's .server-icon draws it at 40px; a feature
// sheet sets --server-icon-size for another.
export function ServerIcon({
  name,
  fileId = "",
}: {
  name: string;
  fileId?: string;
}) {
  const [load, setLoad] = useState<IconLoad | null>(null);
  const { image, letter } = serverIconParts(fileId, load);
  return (
    <span
      className="server-icon"
      data-file-id={image ? fileId : undefined}
      aria-hidden="true"
    >
      {letter && serverInitial(name)}
      {image && (
        <img
          key={fileId}
          src={fileUrl(fileId)}
          alt=""
          onLoad={() => setLoad({ fileId, ok: true })}
          onError={() => setLoad({ fileId, ok: false })}
        />
      )}
    </span>
  );
}
