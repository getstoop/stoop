import { useInstanceStatus } from "../../api/queries";
import { useRecentSignIn } from "../../api/recentSignIn";
import { DeleteAccountForm } from "../../components/DeleteAccountForm";

// The last card under Security. A recent sign-in confirms it's the person
// (ConfirmBanner).
export function DeleteAccountSection() {
  const { data: status } = useInstanceStatus();
  const recent = useRecentSignIn();

  return (
    <section
      className="card delete-account needs-confirm"
      inert={recent === false}
    >
      <h3>Delete your account</h3>
      {status && !status.selfDeletion ? (
        <p className="hint">
          This server doesn't let people delete their own accounts. Ask an
          admin.
        </p>
      ) : (
        <DeleteAccountForm blocked={recent === false} />
      )}
    </section>
  );
}
