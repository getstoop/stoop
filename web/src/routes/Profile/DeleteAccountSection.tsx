import { useRecentSignIn } from "../../api/recentSignIn";
import { DeleteAccountForm } from "../../components/DeleteAccountForm";

// The last card under Security. A recent sign-in confirms it's the person
// (ConfirmBanner).
export function DeleteAccountSection() {
  const recent = useRecentSignIn();

  return (
    <section
      className="card delete-account needs-confirm"
      inert={recent === false}
    >
      <h3>Delete your account</h3>
      <DeleteAccountForm blocked={recent === false} />
    </section>
  );
}
