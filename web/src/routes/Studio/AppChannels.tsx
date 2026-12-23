import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import { useState } from "react";
import { errorText } from "../../api/errors";
import { useChannels } from "../../api/queries";
import {
  type Activity,
  type Desktop,
  getAppHistory,
  previewSource,
  type Snapshot,
  studioKey,
  useDesktop,
  useGitHubIssues,
  useStudioInventory,
} from "../../api/studio";
import { isAlerting } from "../../api/unreads";
import { ChannelGroupHeading } from "../../components/ChannelGroupHeading";
import {
  ChannelViewers,
  useViewers,
  Viewers,
} from "../../components/ChannelViewers";
import {
  CheckIcon,
  ClockIcon,
  LinkIcon,
  PlusIcon,
} from "../../components/Icons";
import { MenuButton } from "../../components/MenuButton";
import { badgeCount } from "../../core/unreads";
import { useSharedChannel } from "../../hooks/useSharedChannel";
import { confirm } from "../../stores/dialogs";
import { useLayoutStore } from "../../stores/layout";
import { useSidePanelStore } from "../../stores/sidePanel";
import {
  CreationModels,
  Elapsed,
  useCreationModels,
} from "../Channel/CreationModels";
import { ActivityBody } from "./ActivityBody";
import { ChatToggle } from "./AppChat";
import { AppChecks } from "./AppChecks";
import { AppFrame, type Health } from "./AppFrame";
import { AppPointers } from "./AppPointers";
import { Mark } from "./Art";
import { useChannelDraft } from "./channelDraft";
import { GitHubBar, sampleFeed } from "./GitHubBar";

const route = "/s/$spaceId/apps/$appId";
const suggestions = [
  [
    "Kinetic sculpture",
    "Make a kinetic sculpture we build together. Everyone can hang a shape, choose its color and give the mobile a push.",
  ],
  [
    "Night market",
    "A night market where we draw signs, run little stalls, trade things and see who’s visiting.",
  ],
  [
    "Group sketchbook",
    "A shared sketchbook with chalk brushes. Let everyone sign their work and undo only their own strokes.",
  ],
];

function Glyph({ id }: { id: string }) {
  const path =
    id === "field"
      ? "M5 5l14 14M5 19L19 5M12 2v20M2 12h20M12 5a7 7 0 1 0 .01 0Z"
      : id === "records"
        ? "M12 2a10 10 0 1 0 .01 0ZM12 9a3 3 0 1 0 .01 0ZM5.5 12A6.5 6.5 0 0 1 12 5.5"
        : id === "note"
          ? "M4 3h16v12l-6 6H4zM14 21v-6h6M8 8h8M8 12h5"
          : "M4 3h6v6H4zM4 14h6v6H4zM15 14h6v6h-6zM17 1.8l4.2 4.2-4.2 4.2L12.8 6z";
  return (
    <svg
      className="app-glyph"
      aria-hidden="true"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <path d={path} />
    </svg>
  );
}

export function AppChannelList({
  spaceId,
  desk,
  loading,
}: {
  spaceId: string;
  desk?: Desktop;
  loading: boolean;
}) {
  const navigate = useNavigate();
  const { draft } = useChannelDraft(spaceId, "new");
  const create = () => {
    useLayoutStore.getState().closeDrawer();
    void navigate({ to: route, params: { spaceId, appId: "new" } });
  };
  const rooms = desk?.windows.filter((w) => !w.hidden) || [];
  return (
    <>
      <ChannelGroupHeading
        label="App channels"
        add="Add app channel"
        onAdd={create}
        divided
      />
      {rooms.map((w) => (
        <AppLink key={w.id} spaceId={spaceId} item={w} />
      ))}
      {((!rooms.length && !loading) ||
        draft.start !== undefined ||
        draft.preview ||
        draft.prompt) && (
        <Link
          to={route}
          params={{ spaceId, appId: "new" }}
          className="channel-link app-link"
          activeProps={{ className: "channel-link app-link active" }}
        >
          {draft.start !== undefined ? <Mark name="spark" /> : <PlusIcon />}
          {draft.start !== undefined
            ? "Building app…"
            : draft.preview
              ? "Private preview"
              : draft.prompt
                ? "Resume draft"
                : "Create an app"}
        </Link>
      )}
    </>
  );
}
function AppLink({ spaceId, item }: { spaceId: string; item: Activity }) {
  const { draft } = useChannelDraft(spaceId, item.id);
  const { data: channels } = useChannels(spaceId);
  const chat = channels?.find((c) => c.id === item.chatId);
  const cache = useQueryClient();
  const unread =
    chat && isAlerting(cache, spaceId, chat) ? chat.unreadCount : 0;
  const classes = "channel-link app-link" + (unread ? " unread" : "");
  return (
    <Link
      to={route}
      params={{ spaceId, appId: item.id }}
      className={classes}
      activeProps={{ className: classes + " active" }}
    >
      <Glyph id={item.id} />
      <span className="channel-name">{item.title}</span>
      <ChannelViewers spaceId={spaceId} channelId={item.chatId} />
      {unread > 0 && (
        <span className="channel-badge" title="Unread chat messages">
          {badgeCount(unread)}
        </span>
      )}
      {draft.start !== undefined ? (
        <small>Building</small>
      ) : draft.preview ? (
        <small>Draft</small>
      ) : null}
    </Link>
  );
}

export function AppChannelPage() {
  const { spaceId, appId } = useParams({ from: "/app/s/$spaceId/apps/$appId" });
  return (
    <Channel key={spaceId + "/" + appId} spaceId={spaceId} appId={appId} />
  );
}

function Channel({ spaceId, appId }: { spaceId: string; appId: string }) {
  const desktop = useDesktop(spaceId);
  const cache = useQueryClient();
  const navigate = useNavigate();
  const creating = appId === "new";
  const live = desktop.desk?.windows.find((w) => w.id === appId);
  const { draft, patch, clear, stage, trial, undo } = useChannelDraft(
    spaceId,
    appId,
  );
  const { preview, busy, panel } = draft;
  const models = useCreationModels();
  const { data: inventory } = useStudioInventory(
    creating || panel === "edit" ? spaceId : undefined,
  );
  const provider = draft.provider || "";
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [pending, setPending] = useState(false);
  // Keystrokes must update synchronously. Query notifications are batched.
  const [prompt, setPrompt] = useState(draft.prompt || "");
  const [note, setNote] = useState(draft.note || "");
  const [change, setChange] = useState(draft.change || "");
  const [savedCode, setSavedCode] = useState("");
  const [shownDraft, setShownDraft] = useState(preview?.draftId);
  function openEditor(panel: "edit" | "history") {
    const side = useSidePanelStore.getState();
    if (side.open?.kind === "appChat" || side.open?.kind === "spaceChanges")
      side.close();
    patch({ panel });
  }
  function typePrompt(value: string) {
    setPrompt(value);
    patch({ prompt: value });
  }
  const [source, setSource] = useState("");
  const [health, setHealth] = useState<Health>();
  const [tested, setTested] = useState<Health>();
  const item = preview
    ? creating
      ? preview.desk?.windows.at(-1)
      : preview.desk?.windows.find((w) => w.id === appId)
    : live;
  const [port, setPort] = useState<MessagePort | null>(null);
  const showPanel = !!panel || creating || !!preview;
  const github = item?.app?.capabilities?.includes("github");
  // Edit against the connected public feed, while test actions continue
  // to use the private draft. New apps and automated checks use fixtures.
  const repo =
    github && live?.app?.capabilities?.includes("github")
      ? live.githubRepo
      : undefined;
  const feed = useGitHubIssues(spaceId, appId, repo);
  const [issue, setIssue] = useState<number>();
  const sharing = useSharedChannel(
    spaceId,
    !showPanel ? live?.chatId : undefined,
  );
  const viewers = useViewers(spaceId, live?.chatId);
  const here = viewers.map((m) => m.username);
  const history = useQuery({
    queryKey: ["app-history", spaceId, appId],
    queryFn: () => getAppHistory(spaceId, appId),
    enabled: panel === "history" && !preview && !!live,
    staleTime: 0,
  });
  const title = creating ? "New app channel" : live?.title || "App channel";
  function resetChecks() {
    setSource("");
    setHealth(undefined);
    setTested(undefined);
    setError("");
  }
  // Each candidate has its own client, checks and follow-up prompt. A failed
  // model call keeps all three attached to the still usable previous draft.
  if (shownDraft !== preview?.draftId) {
    setShownDraft(preview?.draftId);
    setChange(draft.change || "");
    resetChecks();
  }
  function typeChange(value: string) {
    setChange(value);
    patch({ change: value, error: "" });
  }
  async function discard() {
    return (
      !preview ||
      !!draft.restoring ||
      confirm({
        title: "Discard this private preview?",
        body: "This will discard the preview and its private edits. Published apps stay unchanged.",
        action: "Discard preview",
        cancel: "Keep editing",
        danger: true,
      })
    );
  }
  async function cancel() {
    if (!(await discard())) return;
    setPrompt("");
    setNote("");
    setSavedCode("");
    clear();
    resetChecks();
    if (creating) void navigate({ to: "/s/$spaceId", params: { spaceId } });
  }
  async function publish() {
    if (!preview || !item || busy || change.trim()) return;
    patch({ busy: true, error: "" });
    try {
      const value = await desktop.save("publish", {
        draftId: preview.draftId,
        input: note.trim(),
      });
      const published = value.desk?.windows.find((w) => w.id === item.id);
      if (!published) throw new Error("The published channel is unavailable.");
      void cache.invalidateQueries({
        queryKey: ["app-history", spaceId, item.id],
      });
      clear();
      setNote("");
      setPrompt("");
      setSavedCode("");
      resetChecks();
      if (creating)
        void navigate({
          to: route,
          params: { spaceId, appId: item.id },
          replace: true,
        });
    } catch (e) {
      patch({ busy: false, error: errorText(e) });
    }
  }
  async function act(
    control: string,
    input?: string,
    operation: "play" | "githubRepo" = "play",
  ) {
    if (!item) return false;
    if (preview) return trial({ control, input, appId: item.id });
    const current = cache
      .getQueryData<Snapshot>(studioKey(spaceId))
      ?.desk?.windows.find((w) => w.id === item.id);
    if (
      !current ||
      current.app?.version !== item.app?.version ||
      current.githubRepo !== item.githubRepo
    )
      return false;
    setPending(true);
    setError("");
    try {
      await desktop.save(operation, {
        appId,
        control,
        input,
        revision: current.revision,
      });
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      setPending(false);
    }
  }
  async function inspect() {
    if (!preview) return;
    if (source) {
      setSource("");
      return;
    }
    try {
      setSource(await previewSource(spaceId, preview.draftId));
    } catch (e) {
      patch({ error: errorText(e) });
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.origin + location.pathname);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Copy the address from your browser to share this channel.");
    }
  }
  const editing = panel === "edit" || creating;
  const ready = !item?.app || (tested === "ready" && health === "ready");
  const waiting = draft.start !== undefined;
  const changing = !!change.trim();
  const revise = () => {
    if (!changing || busy || !models.ready(provider)) return;
    void stage("revise", { input: change.trim() });
  };
  const broken =
    tested === "failed" ||
    tested === "surface" ||
    tested === "interaction" ||
    health === "failed";
  const unavailable =
    !desktop.enabled || !!desktop.error || (!creating && !live);
  return (
    <main className="channel-view app-channel">
      <header className="channel-header app-channel-header">
        <MenuButton />
        <Glyph id={appId} />
        <strong>{title}</strong>
        {preview ? (
          <span className="app-private">Private preview</span>
        ) : live && here.length > 0 ? (
          <Viewers people={viewers} header />
        ) : null}
        {live && !showPanel && (
          <div className="app-tools">
            <button
              type="button"
              className="icon-button"
              onClick={() => void copy()}
              title={copied ? "Copied" : "Copy channel link"}
              aria-label={copied ? "Copied" : "Copy channel link"}
            >
              {copied ? <CheckIcon /> : <LinkIcon />}
            </button>
            <button
              type="button"
              className="icon-button"
              onClick={() => openEditor("history")}
              aria-label="Version history"
              title="Version history"
            >
              <ClockIcon />
            </button>
            {live.chatId && (
              <ChatToggle
                spaceId={spaceId}
                appId={appId}
                channelId={live.chatId}
              />
            )}
            <button
              type="button"
              className="chip"
              onClick={() => openEditor("edit")}
            >
              <Mark name="pen" />
              Edit app
            </button>
          </div>
        )}
      </header>
      {error && (
        <div role="alert" className="app-warning">
          {error}
          <button
            type="button"
            className="icon-button"
            aria-label="Dismiss"
            onClick={() => setError("")}
          >
            <Mark name="close" />
          </button>
        </div>
      )}
      {desktop.loading ? (
        <div className="centered muted">Opening channel…</div>
      ) : unavailable ? (
        <div className="centered muted">
          This app is unavailable. Choose another channel.
        </div>
      ) : (
        <div className="app-workspace" data-empty={!item}>
          {item && (
            <div className="app-main">
              {github && (
                <GitHubBar
                  key={repo}
                  preview={!!preview}
                  repo={repo}
                  feed={feed}
                  selected={issue}
                  change={(value) => act("", value, "githubRepo")}
                />
              )}
              <section
                className="app-stage"
                aria-label={item.title}
                key={preview?.draftId || "live"}
              >
                {item.app ? (
                  <AppFrame
                    spaceId={spaceId}
                    key={item.app.version + item.app.me}
                    app={item.app}
                    title={item.title}
                    play={act}
                    github={
                      github
                        ? preview && !repo
                          ? sampleFeed
                          : feed.data
                        : undefined
                    }
                    onIssue={github ? setIssue : undefined}
                    presence={preview ? item.app.people : here}
                    activate={() => {}}
                    onLivePort={preview ? undefined : setPort}
                    onHealth={preview ? setHealth : undefined}
                  />
                ) : (
                  <div className="studio channel-surface" data-kind={item.id}>
                    <div className="win-content">
                      <ActivityBody
                        item={item}
                        act={act}
                        busy={pending || !!busy}
                      />
                    </div>
                  </div>
                )}
                {sharing && live?.chatId && (!item.app || port) && (
                  <AppPointers
                    channelId={live.chatId}
                    people={viewers}
                    port={item.app ? port : null}
                  />
                )}
              </section>
            </div>
          )}
          {showPanel && (
            <aside className="app-editor">
              <div className="app-editor-inner">
                <div className="app-editor-title">
                  <h2>
                    {preview
                      ? item?.title
                      : creating
                        ? "What should we make?"
                        : editing
                          ? "Edit app"
                          : "Version history"}
                  </h2>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Close editor"
                    disabled={busy}
                    onClick={() => void cancel()}
                  >
                    <Mark name="close" />
                  </button>
                </div>
                {preview && item ? (
                  <>
                    {draft.restoring ? (
                      <p>
                        {draft.rewind
                          ? "Restoring this snapshot will also replace the shared data. The current version will be saved."
                          : "This preview uses the selected code with current shared data."}
                      </p>
                    ) : (
                      <div className="app-refine">
                        <div className="app-refine-heading">
                          <label htmlFor="preview-change">
                            Edit this preview
                          </label>
                          {changing ? (
                            <button
                              type="button"
                              className="link"
                              disabled={busy}
                              onClick={() => typeChange("")}
                            >
                              Clear
                            </button>
                          ) : (
                            !!draft.previous?.length && (
                              <button
                                type="button"
                                className="link"
                                disabled={busy}
                                onClick={() => void undo()}
                              >
                                Undo last edit
                              </button>
                            )
                          )}
                        </div>
                        <textarea
                          id="preview-change"
                          rows={3}
                          maxLength={2000}
                          value={change}
                          onChange={(e) => typeChange(e.target.value)}
                          disabled={waiting}
                          placeholder="Describe what to add, remove or change…"
                          onKeyDown={(e) => {
                            if (
                              e.key === "Enter" &&
                              (e.metaKey || e.ctrlKey) &&
                              !e.nativeEvent.isComposing
                            ) {
                              e.preventDefault();
                              revise();
                            }
                          }}
                        />
                        <button
                          type="button"
                          className={changing ? "primary" : "chip"}
                          onClick={revise}
                          disabled={
                            busy || !changing || !models.ready(provider)
                          }
                        >
                          <Mark name="spark" />
                          {draft.action === "revise" &&
                          draft.start !== undefined ? (
                            <span role="status">
                              Updating… <Elapsed start={draft.start} />
                            </span>
                          ) : (
                            "Update preview"
                          )}
                        </button>
                        <small>
                          {provider
                            ? `${models.detail(provider) ?? "OpenAI"} receives your request and this version’s code. API charges apply.`
                            : "Your change and this version’s code go to the server model."}{" "}
                          Edits stay private until you publish.
                        </small>
                        {!models.ready(provider) && (
                          <span role="alert">
                            Connect the original model to keep editing.
                          </span>
                        )}
                        {draft.error && (
                          <p role="alert" className="error">
                            {draft.error}
                          </p>
                        )}
                      </div>
                    )}
                    {item.app && (
                      <AppChecks
                        key={preview.draftId}
                        spaceId={spaceId}
                        draftId={preview.draftId}
                        app={item.app}
                        client={health}
                        onResult={setTested}
                      />
                    )}
                    <div className="app-try-tools">
                      <button
                        className="chip"
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setHealth(undefined);
                          void trial({ guest: !preview.guest });
                        }}
                      >
                        {preview.guest
                          ? "Switch back to you"
                          : "Try as a friend"}
                      </button>
                      {item.app && (
                        <>
                          <button
                            className="chip"
                            type="button"
                            disabled={busy}
                            onClick={() => void inspect()}
                          >
                            {source ? "Hide source" : "View source"}
                          </button>
                        </>
                      )}
                    </div>
                    {source && (
                      <textarea
                        readOnly
                        aria-label="Generated source"
                        className="app-code"
                        value={source}
                      />
                    )}
                    {broken && !draft.restoring && !changing && (
                      <>
                        <p>
                          Send the draft code and a short error description to{" "}
                          {models.label(provider)} for repair.{" "}
                          {provider ? "API charges apply." : ""}
                        </p>
                        <button
                          disabled={busy}
                          type="button"
                          className="chip"
                          onClick={() => {
                            setSource("");
                            void stage("repair", {
                              control:
                                tested === "interaction" || tested === "surface"
                                  ? tested
                                  : "startup",
                            });
                          }}
                        >
                          Repair preview
                        </button>
                      </>
                    )}
                    {draft.action === "repair" && draft.start !== undefined && (
                      <span role="status">
                        Repairing… <Elapsed start={draft.start} />
                      </span>
                    )}
                    <details className="app-share-note" open={!!note}>
                      <summary>Public change note (optional)</summary>
                      <label className="app-note">
                        Everyone in the space will see this in Changes.
                        <textarea
                          rows={2}
                          maxLength={240}
                          disabled={busy}
                          value={note}
                          onChange={(e) => {
                            setNote(e.target.value);
                            patch({ note: e.target.value });
                          }}
                          placeholder="Tell the space what’s new…"
                        />
                      </label>
                    </details>
                    {changing && !waiting && (
                      <small>
                        Update the preview or clear your request before
                        publishing.
                      </small>
                    )}
                    <button
                      className="primary"
                      type="button"
                      disabled={!ready || busy || changing}
                      onClick={() => void publish()}
                    >
                      {draft.restoring
                        ? draft.rewind
                          ? "Restore app and data"
                          : "Restore for everyone"
                        : creating
                          ? "Create channel"
                          : "Publish update"}
                    </button>
                    <button
                      type="button"
                      className="link"
                      disabled={busy}
                      onClick={async () => {
                        if (!(await discard())) return;
                        resetChecks();
                        setNote("");
                        patch({
                          preview: undefined,
                          error: "",
                          previous: [],
                          change: "",
                          note: "",
                          restoring: false,
                        });
                      }}
                    >
                      {draft.restoring
                        ? "Back to history"
                        : draft.imported
                          ? "Return to setup"
                          : "Start over"}
                    </button>
                  </>
                ) : editing ? (
                  <>
                    <p>
                      {creating
                        ? "Describe a game, a tool or a place everyone in this space can use together."
                        : "Describe a change to the interface or rules. Everyone can keep using the live version."}
                    </p>
                    <textarea
                      rows={5}
                      maxLength={2000}
                      aria-label="Describe your app"
                      value={prompt}
                      disabled={busy}
                      onChange={(e) => typePrompt(e.target.value)}
                      placeholder={
                        creating
                          ? "Make a little world where we can…"
                          : "What should change?"
                      }
                    />
                    {creating && !prompt && !busy && (
                      <div className="app-ideas">
                        {suggestions.map(([name, idea]) => (
                          <button
                            key={name}
                            type="button"
                            className="chip"
                            onClick={() => typePrompt(idea)}
                          >
                            {name}
                          </button>
                        ))}
                      </div>
                    )}
                    <CreationModels
                      models={models}
                      provider={provider}
                      choose={(p) => patch({ provider: p, error: "" })}
                      purpose={creating ? "add" : "edit"}
                      disabled={!!busy}
                    />
                    <button
                      disabled={
                        busy || !prompt.trim() || !models.ready(provider)
                      }
                      type="button"
                      className="primary"
                      onClick={() => {
                        resetChecks();
                        void stage(creating ? "build" : "edit", {
                          input: prompt.trim(),
                        });
                      }}
                    >
                      <Mark name="spark" />
                      {draft.start !== undefined ? (
                        <span>
                          Building… <Elapsed start={draft.start} />
                        </span>
                      ) : (
                        "Build private preview"
                      )}
                    </button>
                    <small>
                      {waiting
                        ? "You can switch channels while this runs."
                        : creating || live?.app
                          ? "The preview runs generated code in a sandbox. Published apps see member names, presence and their shared data."
                          : "This app uses standard Stoop controls."}
                    </small>
                    {inventory && (creating || live?.app) && (
                      <details className="app-import">
                        <summary>Available in apps</summary>
                        {inventory.capabilities.map((c) => (
                          <p key={c.id}>
                            <strong>{c.label}</strong> {c.description}
                          </p>
                        ))}
                        <p>
                          {inventory.assets
                            .map((a) => a.title + " (" + a.seconds + "s)")
                            .join(" · ")}
                        </p>
                      </details>
                    )}
                    {creating && (
                      <details className="app-import">
                        <summary>Open saved app source</summary>
                        <p>
                          Paste a Stoop program you trust. It opens in a new
                          private preview with fresh test data. Only future
                          edits use the model above.
                        </p>
                        <textarea
                          aria-label="Saved app source"
                          spellCheck={false}
                          className="app-code"
                          placeholder="=== TITLE ==="
                          disabled={busy}
                          value={savedCode}
                          onChange={(e) => setSavedCode(e.target.value)}
                        />
                        <button
                          type="button"
                          className="chip"
                          disabled={busy || !savedCode.trim()}
                          onClick={() =>
                            void stage("import", { input: savedCode })
                          }
                        >
                          Open private preview
                        </button>
                      </details>
                    )}
                  </>
                ) : (
                  <>
                    <p>
                      Preview a saved version before restoring it. Stoop keeps
                      the last ten changes.
                    </p>
                    {history.isLoading ? (
                      <span>Loading versions…</span>
                    ) : history.isError ? (
                      <span role="alert">Couldn’t load history.</span>
                    ) : !history.data?.length ? (
                      <span className="muted">No earlier versions yet.</span>
                    ) : (
                      history.data.map((v) => (
                        <div key={v.revision} className="app-history-item">
                          <strong>{v.title}</strong>
                          <small>
                            Saved by @{v.by} ·{" "}
                            {new Date(v.saved).toLocaleString()}
                          </small>
                          <button
                            type="button"
                            className="chip"
                            disabled={busy}
                            onClick={() =>
                              void stage("restoreDraft", {
                                revision: v.revision,
                              })
                            }
                          >
                            Preview with current data
                          </button>
                          <button
                            type="button"
                            className="chip"
                            disabled={busy}
                            onClick={() =>
                              void stage("restoreDraft", {
                                revision: v.revision,
                                control: "rewind",
                              })
                            }
                          >
                            Preview saved snapshot
                          </button>
                        </div>
                      ))
                    )}
                  </>
                )}
                {draft.error && (!preview || draft.restoring) && (
                  <p role="alert" className="error">
                    {draft.error}
                  </p>
                )}
              </div>
            </aside>
          )}
        </div>
      )}
    </main>
  );
}
