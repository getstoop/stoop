import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api/errors";
import {
  type Design,
  type Desktop,
  designOf,
  previewSource,
  type Snapshot,
  studioRequest,
} from "../../api/studio";
import {
  CreationModels,
  Elapsed,
  ModelNotice,
  type Provider,
  useCreationModels,
} from "../Channel/CreationModels";
import { Mark } from "./Art";
export type Editor = { mode: "add" | "describe" | "edit"; appId?: string };
const wallpapers = [
  ["meadow", "Meadow"],
  ["dusk", "Sunset"],
  ["ink", "Midnight"],
  ["paper", "Graph paper"],
];
const ideas = {
  describe: [
    "Turn this into a midnight arcade. Open straight into Minesweeper.",
    "Give us a pink sunset and put the record shop front and center when we arrive.",
    "Swap the record shop and the minefield.",
  ],
  add: [
    "Create a to-do list with checkboxes.",
    "Moon Relay. Start with a 4×4 board of empty sky. Tap an empty tile to place a moon. You cannot play twice in a row. If we light eight moons together we win. Show the team goal, last player and a restart button.",
    "A jar for weekend ideas. We all add ideas and draw one at random.",
    "A 5×5 garden where we plant flowers together. Count each person's flowers.",
  ],
  edit: ["Add a shared tally of how many moves each person made."],
};
export function Workshop({
  spaceId,
  desktop,
  editor,
  preview,
  setPreview,
  close,
  apply,
}: {
  spaceId: string;
  desktop: Desktop;
  editor: Editor;
  preview?: Snapshot;
  setPreview: (p?: Snapshot) => void;
  close: () => void;
  apply: (
    type: "arrange" | "publish" | "restore",
    value: {
      draftId?: string;
      revision?: number;
      input?: string;
      appId?: string;
    },
  ) => Promise<boolean>;
}) {
  const item = desktop.windows.find((w) => w.id === editor.appId);
  const [prompt, setPrompt] = useState("");
  const [custom, setCustom] = useState(true);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const models = useCreationModels();
  const [provider, setProvider] = useState<Provider>("");
  const other = provider === "openai" ? "" : "openai";
  const [results, setResults] = useState<
    Partial<Record<Provider, { draftId: string; time: string }>>
  >({});
  const [building, setBuilding] = useState<{
    start: number;
    source: Provider;
  }>();
  const [setup, setSetup] = useState(false);
  const options = useRef<HTMLDivElement>(null);
  const [design, setDesign] = useState(() => designOf(desktop));
  const [base] = useState(desktop.layout);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const mode = editor.mode;
  const isApp = mode === "add" ? custom : !!item?.app;
  async function inspect() {
    if (!preview?.draftId) return;
    if (code) {
      setCode("");
      return;
    }
    try {
      setPending(true);
      setCode(await previewSource(spaceId, preview.draftId));
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(false);
    }
  }
  const verb =
    mode === "add"
      ? "Add an activity"
      : mode === "describe"
        ? "Edit space"
        : `Edit ${item?.title}`;
  function tweak(next: Design) {
    setDesign(next);
    setPreview({
      desk: {
        ...desktop,
        ...next,
        windows: desktop.windows.map((w) => ({ ...w, ...next.frames[w.id] })),
      },
      draftId: "",
      revision: 0,
    });
  }
  async function plan(source: Provider) {
    if (!prompt.trim() || pending || !models.ready(source)) return;
    setCode("");
    setError("");
    setPending(true);
    const start = performance.now();
    setBuilding({ start, source });
    const controller = new AbortController();
    request.current = controller;
    try {
      const result = await studioRequest(
        spaceId,
        mode === "add" && custom ? "build" : mode,
        { appId: editor.appId, input: prompt.trim(), provider: source },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setResults((old) => ({
        ...old,
        [source]: {
          draftId: result.draftId,
          time: ((performance.now() - start) / 1000).toFixed(1),
        },
      }));
      setProvider(source);
      setPreview(result);
      options.current?.scrollTo(0, 0);
      if (result.desk) setDesign(designOf(result.desk));
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      setPending(false);
      setBuilding(undefined);
    }
  }
  async function showTrial(source: Provider, guest = false) {
    setCode("");
    const result = results[source];
    if (!result || pending) return;
    setError("");
    setPending(true);
    const controller = new AbortController();
    request.current = controller;
    try {
      const next = await studioRequest(
        spaceId,
        "trial",
        { draftId: result.draftId, guest },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setProvider(source);
      setPreview(next);
      if (next.desk) setDesign(designOf(next.desk));
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      setPending(false);
    }
  }
  async function save(restore = false) {
    setPending(true);
    setError("");
    try {
      const ok =
        restore && item
          ? await apply("restore", { appId: item.id, revision: item.revision })
          : preview?.draftId
            ? await apply("publish", { draftId: preview.draftId })
            : await apply("arrange", {
                revision: base,
                input: JSON.stringify(design),
              });
      if (ok) close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(false);
    }
  }
  const selected =
    design.home === "chat"
      ? "Channels"
      : preview?.desk?.windows.find((w) => w.id === design.home)?.title ||
        "Desktop";
  return (
    <aside className="desk-panel studio-editor">
      <header>
        <strong>{verb}</strong>
        <button type="button" onClick={close} aria-label="Close editor">
          <Mark name="close" />
        </button>
      </header>
      <div className="studio-options" ref={options}>
        {preview ? (
          <>
            <div className="studio-info">
              <b>
                {preview.draftId
                  ? `${provider ? models.detail(provider) : models.label(provider)} · ${results[provider]?.time}s`
                  : "Private preview"}
              </b>
              <p>
                {mode === "describe" || !preview.draftId
                  ? `Everyone will open to ${selected}. `
                  : ""}
                {preview.draftId
                  ? "Test the rules here. Preview moves stay private."
                  : "Shared data stays in place."}
              </p>
            </div>
            {preview.draftId && (
              <>
                <button
                  className="desk-action"
                  disabled={pending}
                  type="button"
                  onClick={() => void showTrial(provider, !preview.guest)}
                >
                  {preview.guest ? "Switch back to you" : "Try as a friend"}
                </button>
                {isApp && (
                  <>
                    <button
                      className="desk-action"
                      type="button"
                      disabled={pending}
                      onClick={() => void inspect()}
                    >
                      {code ? "Hide source" : "View generated source"}
                    </button>
                    {code && (
                      <textarea
                        className="studio-code"
                        aria-label="Generated source"
                        value={code}
                        readOnly
                      />
                    )}
                  </>
                )}
                {models.offered && (
                  <>
                    <h3>Compare previews</h3>
                    <p className="studio-compare-prompt">{prompt}</p>
                    {results[other] ? (
                      <fieldset
                        className="creation-providers"
                        aria-label="Compare previews"
                      >
                        {(["", "openai"] as const).map((p) => (
                          <button
                            key={p}
                            type="button"
                            disabled={pending}
                            aria-pressed={provider === p}
                            onClick={() => {
                              if (p !== provider) void showTrial(p);
                            }}
                          >
                            <b>{p ? models.detail(p) : models.label(p)}</b>
                            <small>{results[p]?.time}s</small>
                          </button>
                        ))}
                      </fieldset>
                    ) : models.ready(other) ? (
                      <>
                        <ModelNotice
                          models={models}
                          provider={other}
                          purpose={mode}
                        />
                        <button
                          className="desk-action"
                          type="button"
                          disabled={pending}
                          onClick={() => void plan(other)}
                        >
                          {building ? (
                            <>
                              Building with {models.label(other)} ·{" "}
                              <Elapsed start={building.start} />
                            </>
                          ) : (
                            `Try with ${models.label(other)}`
                          )}
                        </button>
                      </>
                    ) : setup ? (
                      <ModelNotice
                        models={models}
                        provider={other}
                        purpose={mode}
                      />
                    ) : (
                      <button
                        className="desk-action"
                        type="button"
                        onClick={() => setSetup(true)}
                      >
                        Connect OpenAI to compare
                      </button>
                    )}
                  </>
                )}
              </>
            )}
            {error && <div role="alert">{error}</div>}
            <button
              className="desk-action"
              type="button"
              disabled={pending}
              onClick={() => {
                setPreview();
                setError("");
                setSetup(false);
                setResults({});
                setDesign(designOf(desktop));
              }}
            >
              Back to editing
            </button>
          </>
        ) : (
          <>
            <p>
              {mode === "add"
                ? "Describe what you want to make and what people can do together."
                : mode === "describe"
                  ? "Change how this space works for everyone. Describe an idea or use the controls below."
                  : isApp
                    ? "Describe how the app should look or work. You can keep playing while a preview is made."
                    : "Describe a change to the rules. You can keep playing while a preview is made."}
            </p>
            {mode === "add" && (
              <fieldset
                aria-label="Activity format"
                className="creation-providers"
              >
                <button
                  type="button"
                  disabled={pending}
                  aria-pressed={custom}
                  onClick={() => setCustom(true)}
                >
                  <b>Custom app</b>
                  <small>Full interface</small>
                </button>
                <button
                  type="button"
                  disabled={pending}
                  aria-pressed={!custom}
                  onClick={() => setCustom(false)}
                >
                  <b>Standard</b>
                  <small>Built-in controls</small>
                </button>
              </fieldset>
            )}
            <textarea
              rows={4}
              maxLength={750}
              value={prompt}
              disabled={pending}
              aria-label="Describe your idea"
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                mode === "add"
                  ? "Make a game where we take turns…"
                  : mode === "describe"
                    ? "Turn this into a midnight arcade…"
                    : "What should work differently?"
              }
            />
            <CreationModels
              models={models}
              provider={provider}
              purpose={mode}
              choose={(p) => {
                setProvider(p);
                setError("");
              }}
              disabled={pending}
            />
            {isApp && (
              <small>
                The preview runs generated code in a sandbox with sample
                players. Shared apps see member names and presence. Keep
                personal data out.
              </small>
            )}
            <button
              type="button"
              className="studio-cta"
              disabled={!prompt.trim() || pending || !models.ready(provider)}
              onClick={() => void plan(provider)}
            >
              <Mark name="spark" />
              {building ? (
                <>
                  Building with {models.label(building.source)} ·{" "}
                  <Elapsed start={building.start} />
                </>
              ) : (
                "Preview change"
              )}
            </button>
            {error && <div role="alert">{error}</div>}
            {!pending && (
              <div className="studio-ideas">
                {ideas[mode].map((idea) => (
                  <button
                    type="button"
                    key={idea}
                    onClick={() => setPrompt(idea)}
                  >
                    {idea}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {mode === "describe" && !preview?.draftId && !pending && (
          <>
            <h3>Wallpaper</h3>
            <div className="studio-swatches">
              {wallpapers.map(([id, name]) => (
                <button
                  type="button"
                  className={`wall-${id}`}
                  key={id}
                  aria-pressed={design.theme === id}
                  onClick={() => tweak({ ...design, theme: id })}
                >
                  <i />
                  {name}
                </button>
              ))}
            </div>
            <h3>Space heading</h3>
            <input
              value={design.label}
              maxLength={30}
              placeholder="Use space name"
              aria-label="Space heading"
              onChange={(e) => tweak({ ...design, label: e.target.value })}
            />
            <h3>Open on arrival</h3>
            <div className="studio-choices">
              {[
                { id: "", title: "Desktop" },
                { id: "chat", title: "Channels" },
                ...desktop.windows,
              ].map((w) => (
                <button
                  key={w.id}
                  type="button"
                  aria-pressed={design.home === w.id}
                  onClick={() =>
                    tweak({
                      ...design,
                      home: w.id,
                      frames:
                        w.id && w.id !== "chat"
                          ? {
                              ...design.frames,
                              [w.id]: { ...design.frames[w.id], hidden: false },
                            }
                          : design.frames,
                    })
                  }
                >
                  {w.title}
                </button>
              ))}
            </div>
            <h3>On the desktop</h3>
            <div className="studio-choices">
              {desktop.windows.map((w) => (
                <button
                  type="button"
                  aria-pressed={!design.frames[w.id].hidden}
                  key={w.id}
                  onClick={() => {
                    const f = design.frames[w.id];
                    tweak({
                      ...design,
                      home: w.id === design.home ? "" : design.home,
                      frames: {
                        ...design.frames,
                        [w.id]: { ...f, hidden: !f.hidden },
                      },
                    });
                  }}
                >
                  {design.frames[w.id].hidden ? "+ " : "✓ "}
                  {w.title}
                </button>
              ))}
            </div>
          </>
        )}
        {mode === "edit" && item && !preview && !pending && (
          <>
            <button
              type="button"
              className="desk-action"
              onClick={() => tweak({ ...design, home: item.id })}
            >
              Make this the home screen
            </button>
            {item.canRestore && (
              <button
                type="button"
                className="desk-action"
                onClick={() => void save(true)}
              >
                Restore previous rules
              </button>
            )}
          </>
        )}
      </div>
      {preview && (
        <button
          className="studio-cta"
          type="button"
          onClick={() => void save()}
          disabled={pending}
        >
          {results[other]
            ? `Apply ${models.label(provider)} for everyone`
            : "Apply for everyone"}
        </button>
      )}
    </aside>
  );
}
