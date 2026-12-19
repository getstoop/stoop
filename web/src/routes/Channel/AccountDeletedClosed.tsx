import { LockIcon } from "../../components/Icons";

// Where the composer would be in a one-to-one conversation with someone
// who deleted their account: nobody is there to read a new message.
export function AccountDeletedClosed({ name }: { name: string }) {
  return (
    <div className="posting-closed">
      <LockIcon />
      <p>
        <strong>{name} deleted their account.</strong> You can still read this
        conversation.
      </p>
    </div>
  );
}
