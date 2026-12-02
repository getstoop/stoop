import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { authClient, filesClient } from "../../api/clients";
import { userProfileKey } from "../../api/queries";
import { Avatar } from "../../components/Avatar";
import { Field } from "../../components/Field";
import { ImagePicker } from "../../components/ImagePicker";
import { Tenure } from "../../components/UserProfile/Tenure";
import {
  BIO_MAX,
  DISPLAY_NAME_MAX,
  PRONOUNS_MAX,
  profileEdits,
} from "../../core/profile";
import type { User } from "../../gen/stoop/auth/v1/auth_pb";
import { useFieldErrors } from "../../hooks/useFieldErrors";
import { LocalTimeSetting } from "./LocalTimeSetting";

// The reader's profile page with its fields open: the avatar, the two
// names, the pronouns and the bio, each where the page shows it, and the
// local time switch. One form
// and one UpdateProfile call; the button wakes when any field differs
// from what the server has, and a save goes back to the page. The avatar
// is its own upload and lands at once.
export function ProfileEditor({
  me,
  onDone,
}: {
  me: User;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(me.displayName);
  const [handle, setHandle] = useState(me.username);
  const [pronouns, setPronouns] = useState(me.pronouns);
  const [bio, setBio] = useState(me.bio);
  const [showLocalTime, setShowLocalTime] = useState(me.showLocalTime);
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["displayName", "username", "pronouns", "bio"]);

  // An admin can rename us or clear a field from under us; adopt what
  // the server says for that field.
  useEffect(() => setName(me.displayName), [me.displayName]);
  useEffect(() => setHandle(me.username), [me.username]);
  useEffect(() => setPronouns(me.pronouns), [me.pronouns]);
  useEffect(() => setBio(me.bio), [me.bio]);
  useEffect(() => setShowLocalTime(me.showLocalTime), [me.showLocalTime]);

  const edits = profileEdits(me, {
    displayName: name,
    username: handle,
    pronouns,
    bio,
    showLocalTime,
  });

  // The account, and the public profile the page is drawn from. The page
  // is not mounted while the fields are open, so its query is asked for
  // by name: left to itself it would refetch only once the page is back,
  // and paint the old profile first.
  const refresh = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ["me"] }),
      queryClient.invalidateQueries({
        queryKey: userProfileKey(me.id),
        refetchType: "all",
      }),
    ]);

  // Edit profile unmounts the button that was pressed; the first field
  // takes the focus it would otherwise drop.
  const firstField = useRef<HTMLInputElement>(null);
  useEffect(() => firstField.current?.focus(), []);

  // A save can land after the reader has gone elsewhere; going back to
  // the page is only for a reader who is still here.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!edits) return;
    setBusy(true);
    form.begin();
    try {
      await authClient.updateProfile(edits);
      await refresh();
      if (here.current) onDone();
    } catch (err) {
      form.fail(err);
      setBusy(false);
    }
  };

  const upload = async (bytes: Uint8Array) => {
    await filesClient.uploadAvatar({ data: bytes });
    await refresh();
  };

  return (
    <form
      className="user-profile profile-form"
      aria-label="Edit your profile"
      ref={form.formRef}
      onSubmit={submit}
    >
      <header className="user-profile-header profile-editor-header">
        <div className="profile-editor-avatar">
          <Avatar
            name={me.displayName}
            fileId={me.avatarFileId}
            size="xlarge"
          />
          <ImagePicker
            label={me.avatarFileId ? "Change avatar" : "Upload avatar"}
            onPick={upload}
          />
        </div>
        <div className="profile-editor-fields">
          <Field label="Display name" error={form.errors.displayName}>
            <input
              ref={firstField}
              id="display-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={DISPLAY_NAME_MAX}
              required
            />
          </Field>
          <div className="profile-editor-pair">
            <Field
              label="Username"
              hint={
                me.usernameFrozen
                  ? "Locked by a server admin."
                  : me.usernamePending
                    ? "This one came from your login provider. Make it yours."
                    : "3 to 32 letters, numbers or underscores."
              }
              error={form.errors.username}
            >
              <input
                id="username"
                value={handle}
                onChange={(event) => setHandle(event.target.value)}
                autoComplete="username"
                disabled={me.usernameFrozen}
                required
              />
            </Field>
            <Field
              label="Pronouns"
              counter={`${pronouns.length} / ${PRONOUNS_MAX}`}
              error={form.errors.pronouns}
            >
              <input
                id="pronouns"
                value={pronouns}
                onChange={(event) => setPronouns(event.target.value)}
                maxLength={PRONOUNS_MAX}
                placeholder="she/her"
              />
            </Field>
          </div>
        </div>
      </header>
      <section className="user-profile-section">
        <Field
          label="About"
          counter={`${bio.length} / ${BIO_MAX} · Web addresses become links.`}
          error={form.errors.bio}
        >
          <textarea
            id="bio"
            value={bio}
            onChange={(event) => setBio(event.target.value)}
            maxLength={BIO_MAX}
            rows={3}
            placeholder="Runs the tool library. Ask me about the bandsaw."
          />
        </Field>
      </section>
      <LocalTimeSetting checked={showLocalTime} onChange={setShowLocalTime} />
      <div>
        {form.formError && (
          <p className="error" role="alert">
            {form.formError}
          </p>
        )}
        <div className="profile-editor-actions">
          <button type="submit" className="primary" disabled={busy || !edits}>
            Save changes
          </button>
          <button
            type="button"
            className="chip"
            onClick={onDone}
            disabled={busy}
          >
            Cancel
          </button>
        </div>
      </div>
      <Tenure createdAt={me.createdAt} />
    </form>
  );
}
