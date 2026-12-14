import { Field } from "../Field";
import { Select } from "../Select";
import { BotPermissionPicker } from "./BotPermissionPicker";

// What a bot token is made of: the one space it works in, its name, and
// what it may do there. Shared by New token and the second step of New
// bot, which word the first two fields each their own way.
export function TokenFields({
  spaces,
  spaceId,
  onSpace,
  spaceHint,
  nameLabel,
  namePlaceholder,
  name,
  onName,
  keys,
  onKeys,
  errors,
  autoFocusName,
  spaceLocked,
}: {
  spaces: { id: string; name: string }[];
  spaceId: string;
  onSpace: (id: string) => void;
  spaceHint: string;
  nameLabel: string;
  namePlaceholder?: string;
  name: string;
  onName: (name: string) => void;
  keys: string[];
  onKeys: (keys: string[]) => void;
  errors: { spaceId?: string | null; name?: string | null };
  autoFocusName?: boolean;
  // The space is settled: the bot was already put in it.
  spaceLocked?: boolean;
}) {
  const spaceName = spaces.find((s) => s.id === spaceId)?.name ?? "this space";
  return (
    <>
      <Field label="Space" hint={spaceHint} error={errors.spaceId}>
        <Select
          name="bot-token-space"
          value={spaceId}
          onChange={(e) => onSpace(e.target.value)}
          disabled={spaceLocked}
          required
        >
          {spaces.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        label={nameLabel}
        hint="Name it for where it will be used."
        error={errors.name}
      >
        <input
          name="bot-token-name"
          value={name}
          maxLength={50}
          placeholder={namePlaceholder}
          onChange={(e) => onName(e.target.value)}
          // biome-ignore lint/a11y/noAutofocus: the field the dialog is for
          autoFocus={autoFocusName}
        />
      </Field>
      <BotPermissionPicker
        spaceName={spaceName}
        selected={keys}
        onChange={onKeys}
      />
    </>
  );
}
