import type { CommandName } from "@stoop/core/commands";
import { formatBytes, MAX_ATTACHMENTS, restoreFiles, type UploadedFile } from "@stoop/core/attachments";
import type { ClipFields } from "@stoop/core/clips";
import { useEffect, useRef, useState } from "react";
import { Keyboard } from "react-native";
import { errorText } from "../../api/errors";
import type { LocalFile, UploadOptions } from "../../api/files";
import type { AttachChoice, AttachSource } from "./AttachSheet";
import { type Picked, type PickResult, type PickSource, pickFrom } from "./pickers";
import { canRetry, FULL, recordingUris, splitPending } from "./recording";
import { deleteRecording, deleteRecordings, recordingSize } from "./recordingFiles";

// The files a composer holds for its next message, as web's composer
// holds them: each uploads as it is picked, through the app's one queue
// of upload slots (api/files), and is sent by the id the upload answers
// with. One over the server's cap, or empty, fails before uploading; a
// failure is kept on the item, with the reason, until it is removed by
// hand, and a send leaves it out. A refused send puts its files back
// ahead of any picked since (core/attachments restoreFiles). The
// composer is mounted per channel and per thread, so leaving either
// drops them: its uploads still going are stopped, as is one whose item
// is removed, so neither holds a slot, and a picker answering after
// that is dropped.
//
// A voice clip recorded in the composer (useVoiceRecorder) is held the
// same way, with what marks it a clip (`clip`), which its upload sends
// along. Its file is the app's own recording, so two things differ: a
// failed upload can be tried again with the same file, and a send
// leaves it in the composer (web's rule, recording.ts splitPending);
// and the file is deleted when its item is removed, when its message
// is sent, and when the composer goes.
//
// A file larger than one of the server's parts is sent in parts
// (api/files uploadAttachment), and its item says so as it goes: how far
// it is (`progress`), that the connection dropped and the upload is
// waiting to carry on (`reconnecting`), and the upload the server holds
// for it (`uploadId`). One that failed keeps that id, so it too can be
// tried again, carrying on from the bytes the server kept, and stays in
// the composer through a send as a failed clip does. Stopping one in
// flight removes it from the server (the loop's own doing); a failed one
// is removed there when its item goes or the composer does. Nothing here
// watches the app going to the background: a part cut off by it fails
// or times out, and the loop carries on when the app is back.
//
// A camera clip (the card's Camera button, `recordCamera`) is a video
// the system camera took, marked a clip (cameraClip.ts) so its upload
// says so. Its file is the camera's, not the app's: it is held, sent,
// dropped on a failure and left on the phone exactly as a picked video
// is, and drawn as one.
//
// It also runs the attach sheet for the composer: Attach puts the
// keyboard away and raises it (`attaching`, the composer's to draw);
// once it has gone, the item picked opens its system picker (pickers.ts:
// the photo library, the camera or files), and `reopen` (the card with
// focus) is called when there is something to show or the card was up
// before. A picker's refusal, such as the camera not allowed, is said
// in the card as too many files are. A form (Poll, Find a time, Reminder), offered
// where the composer is given `onForm`, hands over to it once the sheet
// has gone, the card left down: each form is a sheet of its own.

export type PendingFile = {
  key: string;
  uri: string;
  name: string;
  type: string;
  kind: "image" | "video" | "file" | "audio";
  // As the phone measured it, when it did; the server's once uploaded.
  size?: number;
  // A video's length, in milliseconds.
  duration?: number;
  fileId?: string;
  error?: string;
  // A clip: its kind, length and bars. For a voice clip, recorded
  // here, `uri` is the recording, the app's own file; a camera clip's
  // is the system camera's.
  clip?: ClipFields;
  // Failed before any upload (too big, empty): trying again can't help.
  refused?: boolean;
  // A file sent in parts: the upload the server holds for it, how much
  // of it the server has (0 to 1), and whether it is waiting out a
  // dropped connection.
  uploadId?: string;
  progress?: number;
  reconnecting?: boolean;
};

// What the composer's files need of the channel and its server.
export type Uploads = {
  // Uploads a picked file for this channel.
  upload: (file: LocalFile, options: UploadOptions) => Promise<UploadedFile>;
  // Removes from the server an upload in parts that failed.
  cancel: (uploadId: string) => void;
  // The server's cap on one file, and its part size once the server
  // has said (0 for none).
  maxBytes: number;
  partBytes: () => Promise<number>;
};

let made = 0;

export function useAttachments(
  uploads: Uploads,
  reopen: () => void,
  onForm?: (form: CommandName) => void,
) {
  const [files, setFiles] = useState<PendingFile[]>([]);
  // A pick refused as a whole: too many, or the picker failing.
  const [notice, setNotice] = useState<string | null>(null);
  // The list as last set, for two picks before a render to count the room
  // they leave.
  const latest = useRef(files);
  latest.current = files;
  const change = (next: (list: PendingFile[]) => PendingFile[]) => {
    latest.current = next(latest.current);
    setFiles(next);
  };
  const patch = (key: string, update: Partial<PendingFile>) =>
    change((list) => list.map((file) => (file.key === key ? { ...file, ...update } : file)));

  // Each upload still going, by its item's key, to stop; and whether the
  // composer is still there.
  const running = useRef(new Map<string, AbortController>());
  const mounted = useRef(true);
  const uploadsLatest = useRef(uploads);
  uploadsLatest.current = uploads;
  // An unfinished upload in parts has bytes on the server: kept there
  // for a retry after a failure, and taken away with the item. One in
  // flight cancels itself when stopped; asking twice does no harm.
  const cancelUnfinished = (item: PendingFile | undefined) => {
    if (item?.uploadId && !item.fileId) uploadsLatest.current.cancel(item.uploadId);
  };
  useEffect(() => {
    mounted.current = true;
    const going = running.current;
    return () => {
      mounted.current = false;
      for (const controller of going.values()) controller.abort();
      going.clear();
      for (const item of latest.current) cancelUnfinished(item);
      deleteRecordings(recordingUris(latest.current));
    };
  }, []);

  // Uploads an item's file and writes the answer on the item; one sent
  // in parts says how far it is on the way. `resumeId` is the upload a
  // failed try left on the server.
  const start = (item: PendingFile, resumeId?: string) => {
    const controller = new AbortController();
    running.current.set(item.key, controller);
    const during = (update: Partial<PendingFile>) => {
      if (!controller.signal.aborted) patch(item.key, update);
    };
    uploadsLatest.current
      .partBytes()
      .then((partBytes) =>
        uploadsLatest.current.upload(
          { uri: item.uri, name: item.name, type: item.type, size: item.size, clip: item.clip },
          {
            signal: controller.signal,
            partBytes,
            resumeId,
            onStarted: (uploadId) => during({ uploadId }),
            onProgress: (progress) => during({ progress, reconnecting: false }),
            onReconnecting: () => during({ reconnecting: true }),
          },
        ),
      )
      .then(
        (uploaded) =>
          patch(item.key, {
            fileId: uploaded.id,
            name: uploaded.name,
            type: uploaded.contentType,
            size: uploaded.size,
            reconnecting: false,
          }),
        (err) => during({ error: errorText(err), reconnecting: false }),
      )
      .finally(() => {
        if (running.current.get(item.key) === controller) running.current.delete(item.key);
      });
  };

  const add = (picked: Picked[]) => {
    const room = MAX_ATTACHMENTS - latest.current.length;
    setNotice(picked.length > room ? FULL : null);
    for (const file of picked.slice(0, Math.max(0, room))) {
      const item: PendingFile = { ...file, key: `${Date.now()}-${++made}` };
      // Without a size from the picker, the server judges.
      if (file.size === 0) item.error = "The file is empty";
      else if (file.size !== undefined && file.size > uploads.maxBytes) {
        item.error = `Too big — ${capText(uploads.maxBytes)} max`;
      }
      if (item.error) item.refused = true;
      change((list) => [...list, item]);
      if (!item.error) start(item);
    }
  };

  // A recording just made, uploading at once like a picked file. One
  // made as the composer went is dropped.
  const addClip = (clip: Picked) => {
    if (!mounted.current) {
      deleteRecording(clip.uri);
    } else if (latest.current.length >= MAX_ATTACHMENTS) {
      // No room after all: nothing would hold the recording.
      deleteRecording(clip.uri);
      setNotice(FULL);
    } else {
      add([{ ...clip, size: recordingSize(clip.uri) }]);
    }
  };

  // A file whose upload failed, uploaded again: a clip from the same
  // recording, a file in parts from the bytes the server kept.
  const retry = (key: string) => {
    const item = latest.current.find((file) => file.key === key);
    if (!item || !canRetry(item) || running.current.has(key)) return;
    const again = { ...item, error: undefined };
    patch(key, { error: undefined });
    start(again, item.uploadId);
  };

  // Whether it left anything to show: files picked, or why none were.
  const pick = async (source: PickSource): Promise<boolean> => {
    const room = MAX_ATTACHMENTS - latest.current.length;
    if (room <= 0) {
      setNotice(FULL);
      return true;
    }
    // A new pick starts clean: an earlier refusal is not this one's.
    setNotice(null);
    let result: PickResult;
    try {
      result = await pickFrom(source, room);
    } catch (err) {
      if (!mounted.current) return false;
      setNotice(errorText(err));
      return true;
    }
    if (!mounted.current || !result) return false;
    if ("refused" in result) setNotice(result.refused);
    else add(result.picked);
    return true;
  };

  const remove = (key: string) => {
    running.current.get(key)?.abort();
    running.current.delete(key);
    cancelUnfinished(latest.current.find((file) => file.key === key));
    setNotice(null);
    deleteRecordings(recordingUris(latest.current.filter((file) => file.key === key)));
    change((list) => list.filter((file) => file.key !== key));
  };

  // The card's Camera button: the keyboard goes and the system camera
  // takes a video, held as a clip, or says why there is none. It
  // answers whether the keyboard went, for the composer to bring the
  // card back as it does after a recording. One at a time: a second
  // press while the camera is on its way up is dropped. `filming` is
  // that, from the press until the camera has answered, for the
  // composer to keep the microphone off meanwhile; `filmingNow` is the
  // same as of this moment.
  const filmingRef = useRef(false);
  const [filming, setFilming] = useState(false);
  const recordCamera = async (): Promise<boolean> => {
    if (filmingRef.current) return false;
    if (latest.current.length >= MAX_ATTACHMENTS) {
      setNotice(FULL);
      return false;
    }
    filmingRef.current = true;
    setFilming(true);
    Keyboard.dismiss();
    try {
      await pick("cameraClip");
    } finally {
      filmingRef.current = false;
      if (mounted.current) setFilming(false);
    }
    return mounted.current;
  };

  // A send's files, cleared from the composer as it goes (a clip that
  // failed stays, to try again); restore puts them back when it is
  // refused, and delivered says it went, so its recordings can go.
  const take = () => {
    const { sent, kept } = splitPending(latest.current);
    setNotice(null);
    change(() => kept);
    return sent;
  };
  const restore = (sent: PendingFile[]) => {
    if (mounted.current) change((addedSince) => restoreFiles(sent, addedSince));
    else deleteRecordings(recordingUris(sent));
  };
  const delivered = (sent: PendingFile[]) => deleteRecordings(recordingUris(sent));

  // The sheet: up over a screen with the keyboard away, so the field
  // gives the card up; `cardUp` is whether it was.
  const [attaching, setAttaching] = useState(false);
  const cardBefore = useRef(false);
  const reopenLatest = useRef(reopen);
  reopenLatest.current = reopen;
  const formLatest = useRef(onForm);
  formLatest.current = onForm;
  const openSheet = (cardUp: boolean) => {
    cardBefore.current = cardUp;
    Keyboard.dismiss();
    setAttaching(true);
  };
  const sheetClosed = async (choice: AttachChoice | null) => {
    setAttaching(false);
    // Anything that is not a source of files is a command's form.
    if (choice !== null && !isSource(choice)) {
      if (mounted.current) formLatest.current?.(choice);
      return;
    }
    const shown = choice !== null && (await pick(choice));
    if (mounted.current && (shown || cardBefore.current)) reopenLatest.current();
  };

  return {
    files,
    notice,
    uploading: files.some((file) => !file.fileId && !file.error),
    ready: files.some((file) => file.fileId),
    attaching,
    openSheet,
    sheetClosed,
    remove,
    recordCamera,
    filming,
    filmingNow: () => filmingRef.current,
    addClip,
    retry,
    take,
    restore,
    delivered,
  };
}

// "100 MB" for a cap in whole megabytes, as the server words it.
function capText(bytes: number) {
  return bytes % (1024 * 1024) === 0 ? `${bytes / (1024 * 1024)} MB` : formatBytes(bytes);
}

const isSource = (choice: AttachChoice): choice is AttachSource =>
  choice === "library" || choice === "camera" || choice === "files";
