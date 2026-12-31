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
| `/denoise/THIRD-PARTY-NOTICES.txt` | the Rust crates in the noise-removal model, and the Rust standard library | `make denoise-model` |

The first file is the one place to look: its third part says where the
model's is. Neither is committed, and nothing in the app links to them.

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

The three tools do not find a licence the same way. go-licenses and
cargo-about read the licence file and classify its text. `pnpm licenses`
reports what the package's `package.json` says, and the script prints
the licence file beside it without comparing the two.

`make notices` reads the modules and packages already on the machine,
and works with no network once they are there. go-licenses also asks
each module's host (golang.org, google.golang.org, tailscale.com and
the like) where its source lives, to work out a link to the licence,
and has no option to leave that out. The file never prints the link, no
licence text or name comes from those answers, and the output is the
same when they fail.

CI's browser-suite build and Build release run `make notices`, then
`make notices-check` and `make denoise-model-check`, which fail unless
the build about to be embedded holds both files.

**The accepted licences** are three short lists in `deploy/notices/`,
one for each kind of dependency, holding only licences that some
dependency has today:

- `go-accepted.txt` for Go modules,
- `npm-accepted.txt` for npm packages. Two entries are there for one
  package each: Unlicense (`isbot`) and 0BSD (`tslib`),
- `model/about.toml` for the model's crates. CC0-1.0 and
  Unicode-DFS-2016 are accepted there for one crate each, both used
  only while compiling.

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
  `deploy/notices/npm-texts.json`. Three packages are there today. The
  entry is by package name, not version, so an upgrade keeps using the
  text; look at it again when one of those packages moves.
- A crate in the model: the lists in `about.toml` work the same way, and
  [cargo-about's documentation](https://embarkstudios.github.io/cargo-about/)
  covers a crate whose licence file it cannot read (`clarify`).
- A crate in the model that publishes no licence file: cargo-about
  prints the standard text with a blank for the copyright holder, and
  the build stops on that blank (`model/placeholders.awk`). Put the
  licence file from the crate's repository in `model/texts/`, named
  `<crate>-<version>`. Two crates are there today.

**The Rust standard library** is in the model's binary and in no crate
list. Its part of the model's file comes from the copyright documents
the Rust toolchain ships (`model/rust-std.pl` turns them into plain
text), for the library's own source and for each crate the toolchain
holds compiled for WebAssembly. The build stops if a toolchain has no
such documents or they do not name one of those crates.

**What is not covered.** The files cover the Go modules, npm packages
and Rust crates this repository's build links. A release also contains
these, which have no notice in them:

- Inside the Go module `tailscale/web-client-prebuilt`: a compiled web
  bundle with its own npm packages, and the Inter font (SIL Open Font
  License 1.1). Only the module's own licence is printed.
- In the Docker image: the `cloudflared` binary and everything it is
  built from, and the distroless base image.
- `web/src/core/emojiData.ts`, generated from Unicode's emoji data.
- Code that a dependency's published bundle has inlined from somewhere
  else (`livekit-client`'s build includes `ts-debounce`, for one), and
  the small runtime helpers Vite adds to the web app's bundle.
- An image built with `make docker` has the root file only if
  `make notices` ran first.

The desktop app and the mobile app are other programs, with notices
of their own to sort out. The desktop app is built from another
repository. The mobile app is in this one, under `mobile/`, and has no
release process yet; no release here contains it.
