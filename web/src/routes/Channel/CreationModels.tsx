import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { refreshInstanceStatus, useInstanceStatus } from "../../api/queries";

export type Provider = "" | "openai";
export type Purpose = "add" | "edit" | "describe";

export function useCreationModels() {
  const { data } = useInstanceStatus();
  const local = data?.creationModel === "local model";
  return {
    offered: !!data?.creationOpenaiModel,
    ready: (provider: Provider) => !provider || !!data?.creationOpenaiReady,
    label: (provider: Provider) =>
      provider ? "OpenAI" : local ? "Local" : "Server model",
    detail: (provider: Provider) =>
      provider
        ? data?.creationOpenaiModel === "gpt-6.2-sol"
          ? "GPT-6.2 Sol"
          : data?.creationOpenaiModel
        : local
          ? "On this server"
          : data?.creationModel,
  };
}

type Models = ReturnType<typeof useCreationModels>;

export function ModelNotice({
  models,
  provider,
  purpose,
}: {
  models: Models;
  provider: Provider;
  purpose: Purpose;
}) {
  const client = useQueryClient();
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const playground =
    location.hostname === "127.0.0.1" && location.port === "8094";
  const context =
    purpose === "describe"
      ? ", activity titles and IDs, and any rules being edited"
      : purpose === "edit"
        ? " and the existing rules"
        : "";
  if (!models.ready(provider)) {
    return (
      <div className="creation-setup">
        <strong>Connect OpenAI</strong>
        {playground ? (
          <>
            <span>
              In Terminal, run this from the Stoop folder and enter your{" "}
              <a
                target="_blank"
                rel="noreferrer"
                href="https://platform.openai.com/api-keys"
              >
                API key
              </a>{" "}
              at the hidden prompt.
            </span>
            <code>./creations.local connect</code>
            <span>
              Members of this playground can use the key for billed previews.
            </span>
          </>
        ) : (
          <span>Ask the server operator to configure an OpenAI API key.</span>
        )}
        <button
          type="button"
          className="chip"
          disabled={checking}
          onClick={async () => {
            setChecking(true);
            await refreshInstanceStatus(client);
            setChecking(false);
            setChecked(true);
          }}
        >
          {checking ? "Checking…" : "Check connection"}
        </button>
        {checked && !checking && (
          <span role="status">No key detected yet.</span>
        )}
      </div>
    );
  }
  return (
    <small className="creation-notice">
      {provider
        ? `OpenAI receives your prompt${context}. API charges apply. Play stays on Stoop.`
        : `Your prompt${context} go${context ? "" : "es"} to ${models.label("") === "Local" ? "the local model" : models.detail("")}.`}
    </small>
  );
}

export function CreationModels({
  models,
  provider,
  choose,
  disabled,
  purpose,
}: {
  models: Models;
  provider: Provider;
  choose: (provider: Provider) => void;
  disabled: boolean;
  purpose: Purpose;
}) {
  return (
    <div className="creation-models">
      {models.offered && (
        <fieldset className="creation-providers" aria-label="Preview model">
          {(["", "openai"] as const).map((p) => (
            <button
              type="button"
              disabled={disabled}
              aria-pressed={provider === p}
              key={p}
              onClick={() => choose(p)}
            >
              <b>{models.label(p)}</b>
              <small>{models.detail(p)}</small>
            </button>
          ))}
        </fieldset>
      )}
      <ModelNotice models={models} provider={provider} purpose={purpose} />
    </div>
  );
}

export function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span>{Math.floor((now - start) / 1000)}s</span>;
}
