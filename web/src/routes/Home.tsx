import { Navigate } from "@tanstack/react-router";
import { useInstanceStatus, useMyPermissions, useSpaces } from "../api/queries";
import { ServerIcon } from "../components/ServerIcon";
import { Permission } from "../gen/stoop/access/v1/access_pb";
import { SpaceCreationPolicy } from "../gen/stoop/instance/v1/instance_pb";

// Landing view: bounce to the first space, or invite the user to make one.
export function HomePage() {
  const { data: spaces, isLoading } = useSpaces();
  const { data: permissions } = useMyPermissions();
  const { data: status } = useInstanceStatus();
  const canCreateSpace =
    !!permissions?.includes(Permission.SPACES_CREATE) ||
    status?.spaceCreation === SpaceCreationPolicy.EVERYONE;

  if (isLoading) {
    return <div className="centered muted">Loading…</div>;
  }
  if (spaces && spaces.length > 0) {
    return <Navigate to="/s/$spaceId" params={{ spaceId: spaces[0].id }} />;
  }
  return (
    <div className="centered">
      <div className="empty-state home-welcome">
        {status && (
          <ServerIcon
            name={status.instanceName}
            fileId={status.instanceIconFileId}
          />
        )}
        <h2>Welcome to {status?.instanceName || "Stoop"}</h2>
        {status?.instanceDescription && <p>{status.instanceDescription}</p>}
        <p className="home-hint">
          {canCreateSpace
            ? "Create a space, or join one with an invite, from the Add a space button."
            : "Join a space with an invite from the Add a space button."}
        </p>
      </div>
    </div>
  );
}
