import { useState } from "react";
import { errorText } from "../../api/errors";
import type { GitHubFeed, useGitHubIssues } from "../../api/studio";

// Rehearsals need typical Markdown, including non-template headings, to
// exercise the same rendering paths as real issue excerpts.
export const sampleFeed: GitHubFeed = {
  repo: "demo/project",
  fetchedAt: Date.now(),
  issues: [
    {
      number: 42,
      title: "Keep keyboard focus after filtering the list",
      author: "alex",
      labels: ["accessibility", "bug"],
      comments: 4,
      updatedAt: "2026-01-18T12:00:00Z",
      excerpt:
        "### Description\nWhen I filter the list and press `Enter`, keyboard focus jumps back to the top of the page.\n\n### Steps to reproduce\n1. Open [the issue list](https://example.org/issues).\n2. Filter by **bug** and press Enter.\n\n### Expected behavior\n- Keep focus on the selected issue.",
    },
    {
      number: 17,
      title: "Add a compact view for smaller screens",
      author: "sam",
      labels: ["enhancement"],
      comments: 2,
      updatedAt: "2026-01-16T12:00:00Z",
      excerpt: "Can we fit more items into the same view on a phone?",
    },
  ],
};

type Props = {
  preview: boolean;
  repo?: string;
  feed: ReturnType<typeof useGitHubIssues>;
  selected?: number;
  change: (repo: string) => Promise<boolean>;
};

// Only this host UI can connect a new public repository or open a link.
// The frame can suggest an issue number from the current feed.
export function GitHubBar({ preview, repo, feed, selected, change }: Props) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(repo ?? "");
  const [busy, setBusy] = useState(false);
  if (preview && !repo)
    return (
      <div className="github-bar">
        Sample GitHub issues · Live data is available in the published channel.
      </div>
    );
  if (!repo || editing) {
    const save = async (value: string) => {
      setBusy(true);
      try {
        if (await change(value)) setEditing(false);
      } finally {
        setBusy(false);
      }
    };
    return (
      <form
        className="github-bar"
        onSubmit={(e) => {
          e.preventDefault();
          void save(name.trim());
        }}
      >
        <label htmlFor="github-repo">Public GitHub repo</label>
        <input
          id="github-repo"
          placeholder="owner/repository"
          maxLength={140}
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" disabled={busy || !name.trim()}>
          {busy ? "Checking…" : "Connect for everyone"}
        </button>
        {repo && (
          <>
            <button type="button" disabled={busy} onClick={() => void save("")}>
              Disconnect
            </button>
            <button type="button" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </>
        )}
      </form>
    );
  }
  const issue = feed.data?.issues.find((i) => i.number === selected);
  const root = `https://github.com/${repo}/issues`;
  return (
    <div className="github-bar">
      <a target="_blank" rel="noreferrer" href={root}>
        {repo}
      </a>
      {preview ? (
        <small>Live issues · Your test decisions stay private</small>
      ) : (
        <button
          type="button"
          onClick={() => {
            setName(repo);
            setEditing(true);
          }}
        >
          Change
        </button>
      )}
      {issue && (
        <a target="_blank" rel="noreferrer" href={`${root}/${issue.number}`}>
          Open #{issue.number} ↗
        </a>
      )}
      {feed.error ? (
        <span role="alert">
          {feed.data && "Showing saved issues. "}
          {errorText(feed.error)}{" "}
          <button type="button" onClick={() => void feed.refetch()}>
            Retry
          </button>
        </span>
      ) : (
        <span role="status">
          {feed.isFetching
            ? "Syncing issues…"
            : feed.data &&
              `Read only · Synced ${new Date(feed.data.fetchedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}
        </span>
      )}
    </div>
  );
}
