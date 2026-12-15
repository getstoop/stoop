import { useQueryClient } from "@tanstack/react-query";
import {
  type ChangeEvent,
  type FormEvent,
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
// After an add it empties and is ready for the next.
export function AddEmojiForm() {
  const queryClient = useQueryClient();
  const [image, setImage] = useState<Uint8Array | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useFieldErrors(["name", "image"]);
  const fileInput = useRef<HTMLInputElement>(null);
  const imageButton = useRef<HTMLButtonElement>(null);
  const lineId = useId();

  useEffect(() => {
    if (!image) return setPreview(null);
    const url = URL.createObjectURL(new Blob([image as BlobPart]));
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [image]);

  const pick = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    // So the same file can be picked again after a refusal.
    e.target.value = "";
    if (!file) return;
    form.begin();
    if (file.size > MAX_CUSTOM_EMOJI_BYTES) {
      setImage(null);
      form.set("image", CUSTOM_EMOJI_TOO_BIG);
      return;
    }
    setImage(new Uint8Array(await file.arrayBuffer()));
    if (!name) setName(emojiNameFromFile(file.name));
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
          onClick={() => fileInput.current?.click()}
        >
          {preview ? <img src={preview} alt="" /> : <PlusIcon />}
        </button>
        <input
          value={name}
          onChange={(e) => {
            form.begin();
            setName(typedEmojiName(e.target.value));
          }}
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
          disabled={busy || !image || !name || !!refusal}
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
