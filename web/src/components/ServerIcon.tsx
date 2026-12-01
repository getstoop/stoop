import { serverInitial } from "../api/serverIcon";
import { imageStyle } from "./Avatar";

// The server's icon, or the first letter of its name when it has none.
// Decorative: the name is always beside it. The kit's .server-icon draws
// it at 40px; a feature sheet sets --server-icon-size for another.
export function ServerIcon({
  name,
  fileId,
}: {
  name: string;
  fileId?: string;
}) {
  return (
    <span
      className="server-icon"
      style={fileId ? imageStyle(fileId) : undefined}
      data-file-id={fileId || undefined}
      aria-hidden="true"
    >
      {fileId ? null : serverInitial(name)}
    </span>
  );
}
