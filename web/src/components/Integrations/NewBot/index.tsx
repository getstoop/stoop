import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { filesClient, integrationsClient } from "../../../api/clients";
import { errorText, fieldError } from "../../../api/errors";
import { useAllSpaces } from "../../../api/queries";
import { botMayText, botPermissionsFor } from "../../../core/botPermissions";
import { useFieldErrors } from "../../../hooks/useFieldErrors";
import { notice } from "../../../stores/dialogs";
import { Modal } from "../../Modal";
import { TokenFields } from "../TokenFields";
import { TokenReady, type TokenSummary } from "../TokenReady";
import { type Who, WhoStep } from "./WhoStep";

const WHO_FIELDS = ["username", "displayName", "bio"] as const;

// New bot: one path in three steps. Who it is; then the one space it
// starts in, what it may do there and its token's name; then the token,
// shown once. The bot is made at the end of the second step, put in its
// space and given its token; a step that fails after the bot exists is
// tried again from where it stopped, never by making a second bot. Each
// step is its own dialog, so focus starts on the step's first field.
export function NewBot({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data: allSpaces } = useAllSpaces(true);
  const spaces = (allSpaces ?? []).map((s) => ({ id: s.id, name: s.name }));
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [who, setWho] = useState<Who>({
    username: "",
    displayName: "",
    bio: "",
    avatar: null,
  });
  const [spaceId, setSpaceId] = useState("");
  const [tokenName, setTokenName] = useState("");
  const [keys, setKeys] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // How far the making got: the bot, and the space it was put in.
  const [made, setMade] = useState<{ id: string; inSpace: string } | null>(
    null,
  );
  const [token, setToken] = useState<TokenSummary | null>(null);
  const whoForm = useFieldErrors(WHO_FIELDS);
  const whereForm = useFieldErrors(["spaceId", "name", "permissions"]);
  const formId = useId();
  const chosenSpace = spaceId || spaces[0]?.id || "";
  const whoReady = who.username.trim() !== "" && who.displayName.trim() !== "";
  const whereReady =
    chosenSpace !== "" && tokenName.trim() !== "" && keys.length > 0;
  const botName = who.displayName.trim() || who.username.trim();
  const spaceName = spaces.find((s) => s.id === chosenSpace)?.name ?? "";

  const next = (e: FormEvent) => {
    e.preventDefault();
    if (!whoReady) return;
    whoForm.begin();
    setStep(2);
  };

  const create = async (e: FormEvent) => {
    e.preventDefault();
    if (!whereReady || busy) return;
    setBusy(true);
    whereForm.begin();
    let id = made?.id ?? "";
    try {
      if (!id) {
        try {
          const res = await integrationsClient.createBot({
            username: who.username.trim(),
            displayName: who.displayName.trim(),
            bio: who.bio,
          });
          id = res.bot?.id ?? "";
        } catch (err) {
          // Who it is was refused: back to the step that says it.
          const field = fieldError(err)?.field;
          if (field && (WHO_FIELDS as readonly string[]).includes(field)) {
            setStep(1);
            whoForm.fail(err);
            return;
          }
          throw err;
        }
        setMade({ id, inSpace: "" });
        await queryClient.invalidateQueries({ queryKey: ["bots"] });
        if (who.avatar) {
          try {
            await filesClient.uploadBotAvatar({ userId: id, data: who.avatar });
          } catch (err) {
            notice({
              title: "The bot was created",
              body: `Its avatar wasn't saved: ${errorText(err)}`,
            });
          }
        }
      }
      if (made?.inSpace !== chosenSpace) {
        await integrationsClient.addBotToSpace({
          botUserId: id,
          spaceId: chosenSpace,
        });
        setMade({ id, inSpace: chosenSpace });
      }
      const permissions = botPermissionsFor(keys);
      const res = await integrationsClient.createBotToken({
        botUserId: id,
        name: tokenName.trim(),
        spaceId: chosenSpace,
        permissions,
      });
      setToken({
        name: res.token?.name ?? tokenName.trim(),
        secret: res.secret,
        spaceName,
        may: botMayText(res.token?.permissions ?? permissions),
      });
      setStep(3);
    } catch (err) {
      whereForm.fail(err);
    } finally {
      setBusy(false);
      await queryClient.invalidateQueries({ queryKey: ["bots"] });
      await queryClient.invalidateQueries({ queryKey: ["members"] });
    }
  };

  if (step === 3 && token) {
    return (
      <Modal
        key="token"
        title={`“${token.name}” is ready`}
        onClose={onClose}
        footer={
          <button type="button" className="primary" onClick={onClose}>
            Done
          </button>
        }
      >
        <div className="modal-body token-form">
          <p className="eyebrow">Step 3 of 3 · The token</p>
          <TokenReady
            token={token}
            hint={`${botName} is ready. Give this token to the tool that runs it.`}
          />
        </div>
      </Modal>
    );
  }

  if (step === 1) {
    return (
      <Modal
        key="who"
        title="New bot"
        onClose={onClose}
        small
        footer={
          <>
            <button type="button" className="chip" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              form={formId}
              className="primary"
              disabled={!whoReady}
            >
              Next
            </button>
          </>
        }
      >
        <form
          id={formId}
          ref={whoForm.formRef}
          className="modal-body integration-form"
          onSubmit={next}
        >
          <WhoStep who={who} onChange={setWho} errors={whoForm.errors} />
          {whoForm.formError && (
            <p className="error" role="alert">
              {whoForm.formError}
            </p>
          )}
        </form>
      </Modal>
    );
  }

  return (
    <Modal
      key="where"
      title="New bot"
      onClose={onClose}
      // Closing mid-create would lose a token minted for good.
      dismissable={!busy}
      footer={
        <>
          <button
            type="button"
            className="chip"
            onClick={() => setStep(1)}
            disabled={busy || !!made}
          >
            Back
          </button>
          <button
            type="submit"
            form={formId}
            className="primary"
            disabled={busy || !whereReady}
          >
            Create bot
          </button>
        </>
      }
    >
      <form
        id={formId}
        ref={whereForm.formRef}
        className="modal-body token-form"
        onSubmit={create}
      >
        <p className="eyebrow">Step 2 of 3 · Where and what</p>
        <TokenFields
          spaces={spaces}
          spaceId={chosenSpace}
          onSpace={setSpaceId}
          spaceHint="It can act in this space only. You can give it another space later, from its page."
          nameLabel="Token name"
          name={tokenName}
          onName={setTokenName}
          keys={keys}
          onKeys={setKeys}
          errors={whereForm.errors}
          // Once the bot is in a space, a retry finishes there: another
          // space would leave it in this one without a token.
          spaceLocked={!!made?.inSpace}
        />
        {whereForm.formError && (
          <p className="error" role="alert">
            {whereForm.formError}
          </p>
        )}
      </form>
    </Modal>
  );
}
