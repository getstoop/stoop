import type { ReactNode } from "react";
import { useInstanceStatus } from "../../api/queries";
import { ServerIcon } from "../ServerIcon";

// Whose server this is: its icon, its name and, unless a page has its own
// words for the space, its description. Children go under it.
export function Nameplate({
  description = true,
  children,
}: {
  description?: boolean;
  children?: ReactNode;
}) {
  const { data: status } = useInstanceStatus();
  return (
    <>
      <div className="front-door-id">
        {status && (
          <ServerIcon
            name={status.instanceName}
            fileId={status.instanceIconFileId}
          />
        )}
        <h1>{status?.instanceName || "Stoop"}</h1>
      </div>
      {description && status?.instanceDescription && (
        <p className="front-door-description">{status.instanceDescription}</p>
      )}
      {children}
    </>
  );
}
