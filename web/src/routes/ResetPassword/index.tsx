import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { authClient } from "../../api/clients";
import { errorText } from "../../api/errors";
import { isSpentLink } from "../../api/passwordReset";
import { FrontDoor } from "../../components/FrontDoor";
import { LinkWontWork } from "./LinkWontWork";
import { NewPasswordForm } from "./NewPasswordForm";
import { PasswordChanged } from "./PasswordChanged";

// Where a reset email's link lands. Opening it only reads whose account
// it is for; the link is used up by "Set new password".
export function ResetPasswordPage() {
  const search = useSearch({ from: "/reset-password" });
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [token] = useState(search.token);
  const [done, setDone] = useState(false);
  const [spentLater, setSpentLater] = useState(false);

  // The token stays in memory only, out of the address bar and history.
  useEffect(() => {
    if (search.token) {
      void navigate({ to: "/reset-password", search: {}, replace: true });
    }
  }, [search.token, navigate]);

  const reset = useQuery({
    queryKey: ["password-reset", token],
    queryFn: async () => authClient.getPasswordReset({ token: token ?? "" }),
    enabled: !!token,
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
  });

  // Every session was signed out, this browser's included: drop what the
  // cache holds about it, keeping only what this page still shows.
  const finish = () => {
    queryClient.removeQueries({
      predicate: (query) =>
        query.queryKey[0] !== "instance-status" &&
        query.queryKey[0] !== "password-reset",
    });
    setDone(true);
  };

  const spent = spentLater || (reset.isError && isSpentLink(reset.error));

  return (
    <FrontDoor>
      {done ? (
        <PasswordChanged
          username={reset.data?.username}
          onSignIn={() => void navigate({ to: "/login" })}
        />
      ) : !token ? (
        <LinkWontWork>
          <p className="password-reset-text">
            Open the link from your email again.
          </p>
        </LinkWontWork>
      ) : spent ? (
        <LinkWontWork>
          <p className="error front-door-error" role="alert">
            This link has expired or was already used.
          </p>
        </LinkWontWork>
      ) : reset.isError ? (
        <div className="front-door-form">
          <h2 className="front-door-heading">Choose a new password</h2>
          <p className="error front-door-error" role="alert">
            {errorText(reset.error)}
          </p>
          {/* The token is only in memory now, so a reload would lose it. */}
          <button
            type="button"
            className="primary"
            disabled={reset.isFetching}
            onClick={() => void reset.refetch()}
          >
            {reset.isFetching ? "Loading…" : "Try again"}
          </button>
        </div>
      ) : reset.data ? (
        <NewPasswordForm
          token={token ?? ""}
          username={reset.data.username}
          onDone={finish}
          onSpent={() => setSpentLater(true)}
        />
      ) : (
        <p className="front-door-form muted">Loading…</p>
      )}
    </FrontDoor>
  );
}
