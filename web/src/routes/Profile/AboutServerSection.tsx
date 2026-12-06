import { errorText } from "../../api/errors";
import { useInstanceContact, useInstanceStatus } from "../../api/queries";
import { ExternalLinkIcon, MailIcon } from "../../components/Icons";
import { ServerIcon } from "../../components/ServerIcon";
import { SettingRow } from "../../components/SettingRow";
import { serverContact } from "../../core/serverContact";

// What this server is and how to reach whoever runs it: the icon, name
// and description from the public status, and the contact, which only a
// signed-in reader is given.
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
      <section className="card">
        <SettingRow
          title="Contact"
          description="Whoever runs this server. Ask them about anything on it: its people, its messages, your account."
        >
          <Contact />
        </SettingRow>
      </section>
    </>
  );
}

function Contact() {
  const { data, error } = useInstanceContact();
  if (data === undefined) {
    return error ? (
      <p className="error" role="alert">
        Could not read the contact: {errorText(error)}
      </p>
    ) : (
      <p className="muted">Loading…</p>
    );
  }
  const contact = serverContact(data);
  if (!contact) return <p className="muted">No contact set.</p>;
  return (
    <a
      className="about-server-contact"
      href={contact.href}
      {...(contact.kind === "link" && {
        target: "_blank",
        rel: "noopener noreferrer",
      })}
    >
      {contact.text}
      {contact.kind === "link" ? <ExternalLinkIcon /> : <MailIcon />}
    </a>
  );
}
