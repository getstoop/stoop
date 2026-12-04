import type { ReactNode } from "react";
import { useLoadedInstanceStatus } from "../../api/queries";
import { ServerIcon } from "../ServerIcon";

// Whose server this is: its icon, its name and, unless a page has its own
// words for the space, its description. Children go under it. While the
// status is on its way it is empty; if it never comes, it says "Stoop".
export function Nameplate({
  description = true,
  children,
}: {
  description?: boolean;
  children?: ReactNode;
}) {
  const { data: status, isPending } = useLoadedInstanceStatus();
  if (isPending) return null;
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
