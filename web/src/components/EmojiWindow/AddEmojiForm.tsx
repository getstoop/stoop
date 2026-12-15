import { useQueryClient } from "@tanstack/react-query";
import {
  type ChangeEvent,
  type FormEvent,
  type RefObject,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { chatClient } from "../../api/clients";
import { CUSTOM_EMOJI_KEY } from "../../api/customEmoji";
import { fieldError } from "../../api/errors";
import { IMAGE_ACCEPT } from "../../api/files";
import {
  CUSTOM_EMOJI_TOO_BIG,
  emojiNameFromFile,
  MAX_CUSTOM_EMOJI_BYTES,
  typedEmojiName,
} from "../../core/customEmoji";
import { useFieldErrors } from "../../hooks/useFieldErrors";
import { announce } from "../../stores/announcer";
import { PlusIcon } from "../Icons";

const HINT = "PNG, JPEG, WebP or GIF, up to 1 MB. A GIF keeps moving.";

// The row that adds an emoji: the image, its name, and Add. One line
// under it says what an image may be, or why the server refused one.
// After an add it empties and is ready for the next. imageButton is
// the image picker, for the window to put the focus on.
export function AddEmojiForm({
  imageButton,
}: {
  imageButton: RefObject<HTMLButtonElement | null>;
}) {
  const queryClient = useQueryClient();
  const [image, setImage] = useState<Uint8Array | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["name", "image"]);
  const fileInput = useRef<HTMLInputElement>(null);
  const lineId = useId();

  useEffect(() => {
    if (!image) return setPreview(null);
    const url = URL.createObjectURL(new Blob([image as BlobPart]));
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  // A list that answers after the window opened left the focus on the
  // window itself; the first step is here.
  useEffect(() => {
    const active = document.activeElement;
    if (active === document.body || active?.getAttribute("role") === "dialog")
      imageButton.current?.focus();
  }, [imageButton]);

  // As typed, a name: the value is written back with the caret where it
  // was, which every rewrite keeps by changing one character for one. An
  // input method's composition is left alone until it ends.
  const type = (input: HTMLInputElement, composing: boolean) => {
    form.begin();
    const typed = composing ? input.value : typedEmojiName(input.value);
    if (typed !== input.value) {
      const { selectionStart, selectionEnd } = input;
      input.value = typed;
      input.setSelectionRange(selectionStart, selectionEnd);
    }
    setName(typed);
  };

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // So the same file can be picked again after a refusal.
    e.target.value = "";
    if (!file) return;
    form.begin();
    // The old image goes at once, so Add can't send it while this reads.
    setImage(null);
    if (file.size > MAX_CUSTOM_EMOJI_BYTES) {
      form.set("image", CUSTOM_EMOJI_TOO_BIG);
      return;
    }
    setImage(new Uint8Array(await file.arrayBuffer()));
    setName((typed) => typed || emojiNameFromFile(file.name));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!image) return;
    form.begin();
    setBusy(true);
    try {
      await chatClient.addCustomEmoji({ name, image });
      setImage(null);
      setName("");
      announce(`Added :${name}:.`);
      imageButton.current?.focus();
      await queryClient.invalidateQueries({ queryKey: CUSTOM_EMOJI_KEY });
    } catch (err) {
      form.fail(err);
      if (fieldError(err)?.field === "image") {
        setImage(null);
        imageButton.current?.focus();
      }
    } finally {
      setBusy(false);
    }
  };

  const refusal = form.errors.name ?? form.errors.image ?? form.formError;
  return (
    <form className="emoji-add" ref={form.formRef} onSubmit={submit}>
      <div className="emoji-add-row">
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_ACCEPT}
          onChange={pick}
          hidden
        />
        <button
          ref={imageButton}
          type="button"
          className="emoji-add-image"
          data-first-focus
          aria-label={image ? "Change image" : "Choose image"}
          aria-describedby={lineId}
          aria-disabled={busy || undefined}
          onClick={() => {
            if (!busy) fileInput.current?.click();
          }}
        >
          {preview ? <img src={preview} alt="" /> : <PlusIcon />}
        </button>
        <input
          value={name}
          onChange={(e) =>
            type(e.target, (e.nativeEvent as InputEvent).isComposing)
          }
          onCompositionEnd={(e) => type(e.currentTarget, false)}
          // Not disabled, which would drop the focus: what an add sends
          // can't change while it is on its way.
          readOnly={busy}
          placeholder="Name, like bodega_cat"
          aria-label="Name"
          aria-describedby={lineId}
          aria-invalid={form.errors.name ? true : undefined}
          autoComplete="off"
          spellCheck={false}
        />
        <button
          type="submit"
          className="primary"
          // A refused name waits for a new one; any other failure (the
          // network, a full server) may be tried again as it is.
          disabled={busy || !image || !name || !!form.errors.name}
        >
          Add emoji
        </button>
      </div>
      {refusal ? (
        <p className="error" id={lineId} role="alert">
          {refusal}
        </p>
      ) : (
        <p className="hint" id={lineId}>
          {HINT}
        </p>
      )}
    </form>
  );
}
