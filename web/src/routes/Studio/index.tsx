import { Link } from "@tanstack/react-router";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { errorText } from "../../api/errors";
import { useMe, useMembers } from "../../api/queries";
import {
  type Activity,
  type Changes,
  type Desktop,
  designOf,
  type Frame,
  type Operation,
  type Snapshot,
  studioRequest,
  useDesktop,
} from "../../api/studio";
import { useConnectionStore } from "../../stores/connection";
import { Badge, Mark } from "./Art";
import { DesktopChat } from "./DesktopChat";
import { FloatingWindow } from "./FloatingWindow";
import { Pointers } from "./Pointers";
import { type Editor, Workshop } from "./Workshop";
export function Studio({
  spaceId,
  name,
  desktop,
  channelId,
}: {
  spaceId: string;
  name: string;
  desktop: Desktop;
  channelId?: string;
}) {
  const { save } = useDesktop(spaceId);
  const { data: me } = useMe();
  const { data: members } = useMembers(spaceId);
  const online = useConnectionStore((s) => s.online);
  const [front, setFront] = useState("");
  const [editor, setEditor] = useState<Editor>();
  const [preview, setPreview] = useState<Snapshot>();
  const [focus, setFocus] = useState(
    desktop.home === "chat" ? "" : desktop.home,
  );
  const [hidden, setHidden] = useState<string[]>([]);
  const [chat, setChat] = useState(false);
  const [error, setError] = useState("");
  const last = useRef(0);
  const shown = preview?.desk || desktop;
  const previewActivity =
    editor?.mode === "add" ? shown.windows.at(-1)?.id : editor?.appId;
  const expanded = preview
    ? (preview.draftId && previewActivity) || shown.home
    : focus;
  const visible = shown.windows.filter(
    (w) => !w.hidden && (!!preview || !hidden.includes(w.id)),
  );
  const all =
    members?.filter((m) => online.has(m.userId) || m.userId === me?.id) || [];
  useEffect(() => {
    if (!error) return;
    const timeout = setTimeout(() => setError(""), 4500);
    return () => clearTimeout(timeout);
  }, [error]);
  function close() {
    setChat(false);
    setEditor(undefined);
    setPreview(undefined);
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (editor || chat) {
          setEditor(undefined);
          setPreview(undefined);
          setChat(false);
        } else setFocus("");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [editor, chat]);
  function open(target: Editor) {
    close();
    setEditor(target);
  }
  async function send(operation: Operation, changes?: Changes) {
    try {
      const result = await save(operation, changes);
      if (editor && result.desk && operation !== "play") {
        // Keep the newly published app in view even if another activity is home.
        const target =
          editor.mode === "add"
            ? result.desk.windows.at(-1)
            : result.desk.windows.find((w) => w.id === editor.appId);
        const home = result.desk.home === "chat" ? "" : result.desk.home;
        setFocus(target?.app ? target.id : home);
        setHidden([]);
        setFront(target?.id || result.desk.windows.at(-1)?.id || "");
      }
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }
  async function trial(changes: Changes) {
    const draftId = preview?.draftId;
    if (!draftId) return false;
    try {
      const result = await studioRequest(spaceId, "trial", {
        ...changes,
        guest: preview?.guest,
        draftId,
      });
      setPreview((old) => (old?.draftId === draftId ? result : old));
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  }
  function layout(item: Activity, f: Frame) {
    if (preview) return Promise.resolve(false);
    const design = designOf(desktop);
    design.frames[item.id] = {
      x: f.x,
      y: f.y,
      w: f.w,
      h: f.h,
      hidden: f.hidden,
    };
    return send("arrange", {
      revision: desktop.layout,
      input: JSON.stringify(design),
    });
  }
  function pointer(e: PointerEvent<HTMLDivElement>) {
    if (
      e.pointerType !== "mouse" ||
      expanded ||
      editor ||
      chat ||
      performance.now() - last.current < 150
    )
      return;
    last.current = performance.now();
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - rect.left) * 1200) / rect.width);
    const y = Math.round(((e.clientY - rect.top) * 720) / rect.height);
    if (x >= 0 && x <= 1200 && y >= 0 && y <= 720)
      void studioRequest(spaceId, "cursor", { input: `${x},${y}` }).catch(
        () => {},
      );
  }
  function launch(w: Activity) {
    if (w.hidden) void layout(w, { ...w, hidden: false });
    setHidden((old) => old.filter((id) => id !== w.id));
    setFocus("");
    setFront(w.id);
    if (window.matchMedia("(max-width:760px)").matches) setFocus(w.id);
  }
  return (
    <main
      className={`studio wall-${shown.theme}`}
      data-panel={!!(editor || chat)}
    >
      <div className="studio-scenery" />
      <div className="desk-top">
        <div className="desk-logo">
          <svg viewBox="0 0 36 36" width="34" aria-hidden="true">
            <g fill="none" stroke="#fc734a" strokeWidth="6">
              {[0, 45, 90, 135].map((n) => (
                <path key={n} d="M18 1v34" transform={`rotate(${n} 18 18)`} />
              ))}
            </g>
            <circle cx="18" cy="18" r="5.5" fill="#25242e" />
          </svg>
          <strong>{shown.label || name}</strong>
        </div>
        {channelId && (
          <Link
            className="desk-channel-link"
            to="/s/$spaceId/c/$channelId"
            params={{ spaceId, channelId }}
          >
            <Mark name="menu" />
            Channels
          </Link>
        )}
        <div
          className="desk-people"
          title={all.map((m) => m.username).join(", ")}
        >
          {all.slice(0, 4).map((m) => (
            <b key={m.userId}>{m.username.slice(0, 1).toUpperCase()}</b>
          ))}
          <span>
            <i />
            {all.length} online
          </span>
        </div>
        <button
          type="button"
          className="desk-customize"
          onClick={() => open({ mode: "describe" })}
        >
          <Mark name="tune" />
          Edit space
        </button>
      </div>
      <div className="studio-area">
        <div className="desk-stage">
          {preview && (
            <span className="desk-preview">
              {preview.guest ? "Playing as Guest" : "Private preview"}
            </span>
          )}
          <div
            className="desk-canvas"
            onPointerMove={pointer}
            inert={!!preview && !preview.draftId}
          >
            {visible.map((w) => (
              <FloatingWindow
                spaceId={spaceId}
                item={w}
                presence={preview ? w.app?.people : all.map((m) => m.username)}
                key={`${w.id}-${preview?.draftId || ""}-${preview?.guest || false}`}
                front={
                  preview
                    ? w.id === (editor?.appId || shown.windows.at(-1)?.id)
                    : w.id === front
                }
                preview={!!preview}
                previewApp={!!preview?.draftId && previewActivity === w.id}
                activate={() => setFront(w.id)}
                expanded={w.id === expanded}
                move={(f) => layout(w, f)}
                collapse={() => {
                  setHidden((old) => [...old, w.id]);
                  setFocus("");
                }}
                zoom={() => {
                  setFront(w.id);
                  setFocus((f) => (f === w.id ? "" : w.id));
                }}
                edit={() => open({ mode: "edit", appId: w.id })}
                play={(control, input) =>
                  preview
                    ? trial({ appId: w.id, control, input })
                    : send("play", {
                        appId: w.id,
                        control,
                        input,
                        revision: w.revision,
                      })
                }
              />
            ))}
            {!expanded && !editor && <Pointers spaceId={spaceId} />}
          </div>
          {!visible.length && !preview && (
            <button
              className="studio-cta desk-empty"
              type="button"
              onClick={() => open({ mode: "add" })}
            >
              + Make something together
            </button>
          )}
          <nav className="desk-dock" aria-label="Activities" inert={!!preview}>
            {expanded && (
              <button
                type="button"
                title="Back to desktop"
                aria-label="Back to desktop"
                onClick={() => setFocus("")}
              >
                <Mark name="back" />
              </button>
            )}
            {shown.windows
              .filter((w) => !w.hidden)
              .map((w) => (
                <button
                  type="button"
                  key={w.id}
                  aria-label={`Open ${w.title}`}
                  title={w.hidden ? `Show ${w.title} for everyone` : w.title}
                  data-id={w.id}
                  data-open={visible.includes(w)}
                  onClick={() => launch(w)}
                >
                  <Badge id={w.id} />
                  <span>{w.title}</span>
                </button>
              ))}
            <i />
            {channelId && (
              <button
                type="button"
                title="Open chat"
                data-id="chat"
                onClick={() => {
                  close();
                  setChat(!chat);
                }}
              >
                <Badge id="chat" />
                <span>Chat</span>
              </button>
            )}
            <button
              type="button"
              className="desk-add"
              title="Add an activity"
              onClick={() => open({ mode: "add" })}
            >
              <Mark name="plus" /> Add
            </button>
          </nav>
        </div>
        {editor && (
          <Workshop
            key={editor.mode + editor.appId}
            editor={editor}
            spaceId={spaceId}
            desktop={desktop}
            preview={preview}
            setPreview={setPreview}
            close={close}
            apply={send}
          />
        )}
        {chat && channelId && (
          <DesktopChat spaceId={spaceId} channelId={channelId} close={close} />
        )}
      </div>
      {error && (
        <div className="studio-toast" role="alert">
          {error}
        </div>
      )}
    </main>
  );
}
