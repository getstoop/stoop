import { useState } from "react";
import { UserProfile } from "../../components/UserProfile";
import { InstanceRole, type User } from "../../gen/stoop/auth/v1/auth_pb";
import { ProfileEditor } from "./ProfileEditor";

// The account page's Profile section: the reader's own profile page as
// others see it, and, behind Edit profile, the same page with its fields
// open (ProfileEditor). Saving or cancelling comes back to the page.
export function OwnProfile({ me }: { me: User }) {
  const [editing, setEditing] = useState(false);
  if (editing) {
    return <ProfileEditor me={me} onDone={() => setEditing(false)} />;
  }
  return (
    <UserProfile
      spaceId=""
      userId={me.id}
      own={{
        onEdit: () => setEditing(true),
        serverAdmin: me.role === InstanceRole.ADMIN,
      }}
    />
  );
}
