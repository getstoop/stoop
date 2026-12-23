import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import {
  type AppClient,
  type AppFixtures,
  getAppFixtures,
} from "../../api/studio";
import { CheckIcon } from "../../components/Icons";
import { AppFrame, type Health } from "./AppFrame";

export function AppChecks({
  spaceId,
  draftId,
  app,
  client,
  onResult,
}: {
  spaceId: string;
  draftId: string;
  app: AppClient;
  client: Health | undefined;
  onResult: (s: Health | undefined) => void;
}) {
  const fixtures = useQuery({
    queryKey: ["app-check", spaceId, draftId],
    queryFn: () => getAppFixtures(spaceId, draftId),
    staleTime: Infinity,
    retry: false,
  });
  const [results, setResults] = useState<Record<number, Health>>({});
  const record = useCallback(
    (n: number, status: Health) =>
      setResults((prev) => ({ ...prev, [n]: status })),
    [],
  );
  const batch = fixtures.data;
  const invalid = fixtures.isError || (batch && batch.version !== app.version);
  const checks = [client, results[0], results[1]];
  const failed =
    invalid || checks.includes("failed")
      ? "failed"
      : checks.includes("surface")
        ? "surface"
        : checks.includes("interaction")
          ? "interaction"
          : undefined;
  const outcome =
    failed || (checks.every((x) => x === "ready") ? "ready" : undefined);
  useEffect(() => onResult(outcome), [outcome, onResult]);
  const actions = batch?.events.filter((e) => e.ui?.length).length || 0;
  return (
    <div className="app-checks" aria-live="polite">
      {batch && !outcome && (
        <div className="app-rehearsal" aria-hidden="true" inert>
          {[0, 1].map((actor) => (
            <TestFrame
              key={actor}
              actor={actor}
              batch={batch}
              app={app}
              record={record}
            />
          ))}
        </div>
      )}
      <strong>
        {failed
          ? "Check failed"
          : outcome
            ? "Preview checks passed"
            : "Checking both players…"}
      </strong>
      {failed ? (
        <span role="alert">
          {invalid
            ? "Couldn’t load test actions. Rebuild your preview."
            : failed === "surface"
              ? "The player is missing or too small on one screen."
              : failed === "interaction"
                ? "A simulated gesture missed its action."
                : "The app couldn’t start or update on both screens."}
        </span>
      ) : (
        <>
          {batch && (
            <span>
              <CheckIcon />
              {batch.events.length} sample moves across two players
            </span>
          )}
          {outcome && app.capabilities?.includes("media") && (
            <span>
              <CheckIcon /> Playback actions and player size checked. Test sound
              {app.capabilities.includes("youtube")
                ? " and YouTube access"
                : ""}{" "}
              on this device.
            </span>
          )}
          {!!batch?.previous && (
            <span>
              <CheckIcon />
              {batch.previous} previous moves replayed
            </span>
          )}
          {outcome && (
            <span>
              <CheckIcon />
              Wide and narrow screens
              {actions
                ? ` · ${actions} UI test${actions === 1 ? "" : "s"}`
                : ""}
            </span>
          )}
        </>
      )}
    </div>
  );
}

function TestFrame({
  app,
  batch,
  actor,
  record,
}: {
  app: AppClient;
  batch: AppFixtures;
  actor: number;
  record: (n: number, s: Health) => void;
}) {
  const people = ["Alex", "Sam"];
  return (
    <AppFrame
      app={{ ...app, state: batch.states[0], me: people[actor], people }}
      title={`Test player ${actor + 1}`}
      presence={people}
      activate={() => {}}
      play={async () => false}
      rehearsal={{ ...batch, actor }}
      onHealth={(status) => record(actor, status)}
    />
  );
}
