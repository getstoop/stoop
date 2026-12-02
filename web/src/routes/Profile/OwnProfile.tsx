import { useNavigate, useSearch } from "@tanstack/react-router";
import { UserProfile } from "../../components/UserProfile";
import { InstanceRole, type User } from "../../gen/stoop/auth/v1/auth_pb";
import { ProfileEditor } from "./ProfileEditor";

// The account page's Profile section: the reader's own profile page as
// others see it, and, behind Edit profile, the same page with its fields
// open (ProfileEditor). Saving or cancelling comes back to the page.
// Which of the two is showing is ?edit in the address, so Edit profile on
// the reader's card can land on the fields; it is replaced, never pushed,
// so Back still leaves the account page in one step.
export function OwnProfile({ me }: { me: User }) {
  const navigate = useNavigate();
  const { edit } = useSearch({ strict: false }) as { edit?: true };
  const show = (editing: boolean) =>
    navigate({
      to: "/profile",
      search: editing ? { edit: true } : {},
      replace: true,
    });
  if (edit) {
    return <ProfileEditor me={me} onDone={() => show(false)} />;
  }
  return (
    <UserProfile
      spaceId=""
      userId={me.id}
      own={{
        onEdit: () => show(true),
        serverAdmin: me.role === InstanceRole.ADMIN,
      }}
    />
  );
}
