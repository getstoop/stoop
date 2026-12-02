import { Navigate, useParams } from "@tanstack/react-router";
import { useMe } from "../api/queries";
import { MenuButton } from "../components/MenuButton";
import { UserProfile } from "../components/UserProfile";

// Someone's profile page, in the main column: /s/$spaceId/u/$userId
// beside a space's channel list, /dm/u/$userId beside the conversation
// list, so the sidebar the reader came from stays put. The reader's own
// profile is their account page.
export function UserProfilePage() {
  const { spaceId = "", userId } = useParams({ strict: false }) as {
    spaceId?: string;
    userId: string;
  };
  const { data: me } = useMe();
  if (me?.id === userId) {
    return <Navigate to="/profile" replace />;
  }
  return (
    <div className="profile-page">
      <header className="channel-header">
        <MenuButton />
        <span className="channel-title">Profile</span>
      </header>
      <main className="profile-page-main">
        <UserProfile spaceId={spaceId} userId={userId} />
      </main>
    </div>
  );
}
