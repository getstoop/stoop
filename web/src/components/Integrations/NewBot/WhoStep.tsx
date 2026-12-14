import { useEffect, useState } from "react";
import { Field } from "../../Field";
import { BotIcon } from "../../Icons";
import { ImagePicker } from "../../ImagePicker";

export const BIO_MAX = 300;

export type Who = {
  username: string;
  displayName: string;
  bio: string;
  avatar: Uint8Array | null;
};

// Step 1: who the bot is. Its face, its names and a line about what it
// is for, which its profile shows.
export function WhoStep({
  who,
  onChange,
  errors,
}: {
  who: Who;
  onChange: (who: Who) => void;
  errors: { username?: string; displayName?: string; bio?: string };
}) {
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!who.avatar) return setPreview(null);
    const url = URL.createObjectURL(new Blob([who.avatar as BlobPart]));
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [who.avatar]);

  return (
    <>
      <p className="eyebrow">Step 1 of 3 · Who it is</p>
      <div className="bot-edit-avatar">
        <span
          className="avatar medium"
          // off-scale: the picked image, before it is uploaded
          style={
            preview
              ? {
                  backgroundImage: `url(${preview})`,
                  backgroundSize: "cover",
                  backgroundPosition: "center",
                }
              : undefined
          }
        >
          {preview ? null : <BotIcon />}
        </span>
        <ImagePicker
          label={who.avatar ? "Change avatar" : "Choose avatar"}
          busyLabel="Reading…"
          onPick={async (bytes) => onChange({ ...who, avatar: bytes })}
        />
      </div>
      <Field label="Username" error={errors.username}>
        <input
          name="bot-username"
          value={who.username}
          maxLength={32}
          placeholder="e.g. homeassistant"
          onChange={(e) => onChange({ ...who, username: e.target.value })}
          // biome-ignore lint/a11y/noAutofocus: the first field of the dialog
          autoFocus
        />
      </Field>
      <Field label="Display name" error={errors.displayName}>
        <input
          name="bot-display-name"
          value={who.displayName}
          maxLength={50}
          placeholder="e.g. Home Assistant"
          onChange={(e) => onChange({ ...who, displayName: e.target.value })}
        />
      </Field>
      <Field
        label="What it is for"
        counter={`${who.bio.length} / ${BIO_MAX}`}
        hint="Shown on its profile, so people can tell what it does."
        error={errors.bio}
      >
        <textarea
          name="bot-bio"
          value={who.bio}
          maxLength={BIO_MAX}
          rows={3}
          onChange={(e) => onChange({ ...who, bio: e.target.value })}
        />
      </Field>
    </>
  );
}
