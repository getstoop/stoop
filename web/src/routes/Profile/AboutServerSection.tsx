import { errorText } from "../../api/errors";
import { useInstanceAdmins, useInstanceStatus } from "../../api/queries";
import {
  DataTable,
  PersonCell,
  type TableColumn,
} from "../../components/DataTable";
import { ServerIcon } from "../../components/ServerIcon";
import { CONTACT_LABEL, CONTACT_URL } from "../../core/contact";
import type { InstanceAdmin } from "../../gen/stoop/instance/v1/user_pb";
import { useUserActions } from "../../hooks/useUserActions";

// What this server is and who runs it: the icon, name and description
// from the public status, and its admins, whom a member reaches by
// direct message. Only a signed-in reader is given the list. Last, who
// publishes the app and their contact page (core/contact.ts).
export function AboutServerSection() {
  const { data: status } = useInstanceStatus();
  return (
    <>
      <section className="card about-server">
        {status && (
          <ServerIcon
            name={status.instanceName}
            fileId={status.instanceIconFileId}
          />
        )}
        <div className="about-server-text">
          <h3>{status?.instanceName || "Stoop"}</h3>
          {status?.instanceDescription && (
            <p className="muted">{status.instanceDescription}</p>
          )}
        </div>
      </section>
      <section className="card server-admins">
        <h3>Server admins</h3>
        <p className="muted small">
          The people who run this server. Message them about anything on it: its
          people, its messages, your account.
        </p>
        <Admins />
      </section>
      <section className="card about-app">
        <h3>The app</h3>
        <p className="muted small">
          Stoop is published by getstoop LLC. This server is run by the people
          above. For anything about the app itself, contact getstoop LLC at{" "}
          <a href={CONTACT_URL} target="_blank" rel="noopener noreferrer">
            {CONTACT_LABEL}
          </a>
          .
        </p>
      </section>
    </>
  );
}

// The server's order is kept: the owner first, then by name.
function Admins() {
  const { data: admins, error } = useInstanceAdmins();
  if (admins === undefined && error) {
    return (
      <p className="error" role="alert">
        Could not read the admins: {errorText(error)}
      </p>
    );
  }
  return (
    <DataTable
      rows={admins}
      columns={COLUMNS}
      rowId={(admin) => admin.userId}
      noun={["admin", "admins"]}
      empty="This server has no admins."
      ordered
    />
  );
}

const COLUMNS: TableColumn<InstanceAdmin>[] = [
  {
    id: "person",
    header: "Person",
    cell: ({ row: { original: admin } }) => (
      <PersonCell
        name={admin.displayName}
        username={admin.username}
        avatarFileId={admin.avatarFileId}
        badges={
          admin.owner && (
            <span className="badge" title="Owns this server">
              owner
            </span>
          )
        }
      />
    ),
  },
  {
    id: "actions",
    header: "",
    meta: { width: 110, actions: true },
    cell: ({ row: { original: admin } }) => <MessageAdmin admin={admin} />,
  },
];

// Opens the conversation the way a person's card does
// (hooks/useUserActions.ts), a refusal such as a block included. Nothing
// on the reader's own row.
function MessageAdmin({ admin }: { admin: InstanceAdmin }) {
  const { isSelf, message } = useUserActions({
    spaceId: "",
    userId: admin.userId,
    profile: undefined,
  });
  if (isSelf) return null;
  return (
    <button
      type="button"
      className="chip"
      aria-label={`Message ${admin.displayName || admin.username}`}
      onClick={message}
    >
      Message
    </button>
  );
}
