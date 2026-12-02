import { Code, ConnectError } from "@connectrpc/connect";
import {
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { errorText } from "../../../api/errors";
import { createReminder, type SetReminder } from "../../../api/reminders";
import { keepFocusIn } from "../../../components/dialogKeys";
import { Field } from "../../../components/Field";
import { Modal } from "../../../components/Modal";
import { parseTokens } from "../../../core/markdown";
import {
  type MentionRef,
  mentionMembers,
  tokensAsText,
  withTypedMentions,
} from "../../../core/mentions";
import {
  checkReminderForm,
  deviceTimeZone,
  newReminderForm,
  type ReminderRefusal,
  reminderRefusal,
  reminderRequest,
  reminderTextProblemText,
  reminderTimeProblemText,
  withChoice,
  withCustom,
  withText,
} from "../../../core/reminderForm";
import { notice } from "../../../stores/dialogs";
import { type ReminderMentions, ReminderText } from "./ReminderText";
import { WhenField } from "./WhenField";

// How often the times the presets land on are worked out again while the
// form is open, so what they say keeps up with the clock.
const TICK_MS = 15_000;

// Set a reminder (docs/architecture/web.md → Reminders): the text and
// when. Set reminder is on only once the form is one the server takes
// (core/reminderForm), and off while it is out. The request names the
// preset, or the picked wall-clock time and the device's time zone, and
// the server works out the instant from its own clock. A refusal is said on the field it is
// about, or above the actions, and leaves everything as chosen. The
// reminder goes to the channel the form was opened in, whatever the page
// shows by then; onSet hears of it even if the form was closed meanwhile,
// so its notice and Undo are never lost. The text offers the composer's
// mentions (ReminderText): the field holds them as their readers see
// them, and the request carries their tokens.
export function ReminderForm({
  channelId,
  where,
  text = "",
  mentions,
  onClose,
  onSet,
}: {
  channelId: string;
  // The channel it posts in, as the subtitle names it; none for a
  // conversation.
  where: ReactNode;
  // The text it opens with: the words typed after /remind, with the
  // composer's mention tokens.
  text?: string;
  // Who the text may mention: the composer's candidates.
  mentions: ReminderMentions;
  onClose: () => void;
  onSet: (set: SetReminder) => void;
}) {
  const formId = useId();
  const [channel] = useState(channelId);
  // The form's text is what the field shows: each mention the composer
  // handed over as its @handle or #name, and kept as picked.
  const [opened] = useState(() => newReminderForm(text));
  const [form, setForm] = useState(() =>
    withText(opened, tokensAsText(opened.text)),
  );
  const [picked, setPicked] = useState<MentionRef[]>(() =>
    parseTokens(opened.text).flatMap((part) =>
      part.type === "mention" ? [part.mention] : [],
    ),
  );
  const [now, setNow] = useState(() => new Date());
  const [setting, setSetting] = useState(false);
  const [failure, setFailure] = useState<ReminderRefusal | null>(null);
  const check = checkReminderForm(form, now);
  // The guard against a second request, set at once: state alone lets two
  // submits in one task both through.
  const settingRef = useRef(false);
  // Whether the form is still open when the answer comes.
  const open = useRef(true);
  useEffect(() => {
    // Set again on mount: StrictMode unmounts and mounts it once more.
    open.current = true;
    const tick = window.setInterval(() => setNow(new Date()), TICK_MS);
    return () => {
      open.current = false;
      window.clearInterval(tick);
    };
  }, []);

  const change = (next: (current: typeof form) => typeof form) => {
    setForm(next);
    setFailure(null);
    setNow(new Date());
  };

  const set = async (event?: FormEvent) => {
    event?.preventDefault();
    if (settingRef.current) return;
    const sentAt = new Date();
    // The words as the field shows them, each mention picked or typed in
    // full as its token, as the composer sends them.
    const sending = withText(
      form,
      withTypedMentions(
        form.text,
        {
          members: mentionMembers(mentions.members),
          groups: mentions.groups,
          channels: mentions.channels,
        },
        picked,
      ),
    );
    const request = reminderRequest(sending, channel, sentAt, deviceTimeZone());
    // Judged again at this moment: a picked time may have gone by.
    setNow(sentAt);
    const shown = checkReminderForm(form, sentAt).at;
    if (!request || !shown) return;
    settingRef.current = true;
    setSetting(true);
    setFailure(null);
    let answer: SetReminder;
    try {
      answer = await createReminder(request, shown);
    } catch (err) {
      settingRef.current = false;
      // Closed meanwhile: the form is gone, so the refusal is a notice.
      if (!open.current) {
        notice({ title: "Couldn't set the reminder", body: errorText(err) });
        return;
      }
      setFailure(reminderRefusal(saidByServer(err)));
      setSetting(false);
      return;
    }
    onSet(answer);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    keepFocusIn(event);
  };

  const textProblem =
    failure?.field === "text"
      ? failure.text
      : check.text && reminderTextProblemText(check.text);
  // A picked time this device's clock reads as gone by, under a minute
  // or over a year away is a caution that stops nothing, since the
  // server's clock decides; the server's refusal is the problem.
  const whenProblem = failure?.field === "when" ? failure.text : null;
  const whenCaution = check.when ? reminderTimeProblemText(check.when) : null;

  return (
    // Holds the whole dialog, so Tab goes round it rather than out to
    // the page (the Modal has no trap of its own).
    // biome-ignore lint/a11y/noStaticElementInteractions: keys for the dialog it holds
    <div className="reminder-form-dialog" onKeyDown={onKeyDown}>
      <Modal
        title="Set a reminder"
        onClose={onClose}
        footer={
          <>
            <button type="button" className="chip" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              form={formId}
              className="primary"
              disabled={setting || !check.canSet}
              aria-busy={setting || undefined}
            >
              {setting ? "Setting…" : "Set reminder"}
            </button>
          </>
        }
      >
        <form
          id={formId}
          className="modal-form reminder-form"
          onSubmit={set}
          noValidate
        >
          <p className="reminder-form-where">
            {where ? (
              <>Posts in {where} for everyone when the time comes.</>
            ) : (
              "Posts in this conversation when the time comes."
            )}
          </p>
          <Field label="Reminder" error={textProblem || null}>
            {(control) => (
              <ReminderText
                control={control}
                value={form.text}
                mentions={mentions}
                readOnly={setting}
                onChange={(value) =>
                  change((current) => withText(current, value))
                }
                onPick={(mention) =>
                  setPicked((current) => [...current, mention])
                }
              />
            )}
          </Field>
          <WhenField
            form={form}
            now={now}
            problem={whenProblem || null}
            caution={whenCaution}
            locked={setting}
            onChoice={(choice) =>
              change((current) => withChoice(current, choice))
            }
            onCustom={(value) =>
              change((current) => withCustom(current, value))
            }
          />
          {failure && failure.field === null && (
            <p className="error reminder-form-failure" role="alert">
              {failure.text}
            </p>
          )}
        </form>
      </Modal>
    </div>
  );
}

// The server's own words, for a refusal that is a rule it holds (a line
// or a time it would not take, the cap, a channel the person can't post
// in); null for anything that may pass on a second try.
function saidByServer(err: unknown): string | null {
  return err instanceof ConnectError && SAID_BY_SERVER.has(err.code)
    ? err.rawMessage
    : null;
}

const SAID_BY_SERVER = new Set([
  Code.InvalidArgument,
  Code.PermissionDenied,
  Code.FailedPrecondition,
  Code.NotFound,
  Code.ResourceExhausted,
]);
