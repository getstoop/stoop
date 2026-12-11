# Releasing Stoop

A release is four steps on GitHub. Nobody tags by hand.

1. **Cut the release candidate.** Actions → **Cut release candidate** →
   Run workflow, on `main`, with the version (`0.4.0`). It opens the pull
   request "Release 0.4.0".
2. **Review and merge it.** Rewrite `deploy/release-notes.md` in the pull
   request first: what changed for operators, any pin that moved,
   contract migrations by name, known issues.
3. **Wait for Build release.** The merge starts it. It leaves a draft
   release and the image `ghcr.io/getstoop/stoop:0.4.0`.
   If its build job was skipped, GitHub did not link the merge to the
   pull request: start it by hand, Actions → **Build release** → Run
   workflow, on `main`, with the version.
4. **Publish the draft** from the Releases page. That makes the tag and
   moves `latest`.

Then check what was published: a cold install from the quick start, and
an instance of the previous release upgraded with `stoop upgrade`, rolled
back with `stoop upgrade rollback`, and upgraded again. Anything wrong
becomes the next release.

To drop a release, close the pull request, or delete the draft once it
is built.

The `cloudflared` pin in the two Dockerfiles is moved by hand, in the
release candidate or before it.

The noise-removal model's pins are in `deploy/Dockerfile.denoise` and are
moved by hand too, in a pull request of their own
([architecture/voice.md](architecture/voice.md#the-noise-removal-model)).
Build release always builds the model's files from those pins, never
from a cache, and fails if the web build it is about to embed lacks any
of them. It writes the [third-party notices](#third-party-notices) the
same way, and fails without them.

## Versions

Semantic-ish, from `v0.1.0`: a minor for features and any schema change, a
patch for fixes that touch neither. While the major is 0 the API and
schema may change between minors, and the release notes say when they do.
What every release promises regardless: it upgrades in place from the
release before it, and it can be rolled back one release
([architecture/data.md → Upgrades and rollback](architecture/data.md#upgrades-and-rollback)).

A release is cut from `main`, so it carries everything merged since the
last one. There are no release branches.

## Third-party notices

A release contains other people's open-source software, and their
licences ask that the licence text go wherever a copy goes. Every
release carries those texts in files the server serves:

| Served at | What it covers | Written by |
| --- | --- | --- |
| `/THIRD-PARTY-NOTICES.txt`, part 1 | the Go modules compiled into the server, and Go itself | `make notices` |
| `/THIRD-PARTY-NOTICES.txt`, part 2 | the npm packages the web app is built from | `make notices` |
| `/denoise/THIRD-PARTY-NOTICES.txt` | the Rust crates in the noise-removal model | `make denoise-model` |

The first file is the one place to look: its third part says where the
model's is. Neither is committed, and nothing in the app links to them.
They cover what this repository builds. The desktop app and the mobile
apps are other programs, built elsewhere, and are not covered; nor is
anything else in the Docker image (`cloudflared`, the base image).

**How they are made.** `make notices` runs `scripts/notices.mjs`, which
asks [go-licenses](https://github.com/google/go-licenses) (a released
version, named in the `Makefile`) which modules `./cmd/stoop` links on
each platform a release is built for, and asks `pnpm licenses` for the
web app's production dependencies, then prints each licence file once
with the names it covers. It writes `web/public/THIRD-PARTY-NOTICES.txt`,
which the next `make build` embeds. The model's file comes out of the
model's own build, written by cargo-about
([architecture/voice.md](architecture/voice.md#licence)). `make notices`
takes a few seconds. `make build` runs neither, so a local binary may
have no notices, and answers those paths with the app's page.

CI's browser-suite build and Build release run `make notices`, then
`make notices-check` and `make denoise-model-check`, which fail unless
the build about to be embedded holds both files.

**The accepted licences** are three short lists in `deploy/notices/`,
one for each kind of dependency, holding only licences that some
dependency has today:

- `go-accepted.txt` for Go modules,
- `npm-accepted.txt` for npm packages,
- `model/about.toml` for the model's crates.

**When a build fails on a licence**, the message names the dependency
and its licence. That is the check working: a dependency arrived, or
changed its terms, and somebody has to read them.

- A permissive licence that is only new to the list (it asks for its
  notice to be kept and nothing else): add its SPDX identifier to that
  list, in the pull request that brings the dependency in, and say so in
  the description.
- Anything that asks for more, such as publishing source (GPL, LGPL,
  AGPL, MPL), or forbids commercial use, or is somebody's own wording:
  do not add it. Ask the operator, or use another dependency.
- No licence that can be identified: the same. A Go module with a
  licence file go-licenses cannot classify, or an npm package with no
  `license` in its `package.json`, is not one to ship on a guess.
- An npm package with an accepted licence that publishes no licence
  file: put the text from its source repository under
  `deploy/notices/npm-texts/` and name it in
  `deploy/notices/npm-texts.json`. Three packages are there today.
- A crate in the model: the lists in `about.toml` work the same way, and
  [cargo-about's documentation](https://embarkstudios.github.io/cargo-about/)
  covers a crate whose licence file it cannot read (`clarify`).
