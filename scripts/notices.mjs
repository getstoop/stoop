#!/usr/bin/env node
// Writes the third-party notices file a Stoop release ships
// (docs/releasing.md → Third-party notices) to standard output.
//
//   node scripts/notices.mjs <path to go-licenses>
//
// `make notices` runs it. Two parts are worked out here: the Go modules
// compiled into the server, found by go-licenses, and the npm packages
// the web app is built from, found by `pnpm licenses`. The third part,
// the noise-removal model, has a file of its own that the model's build
// writes (deploy/Dockerfile.denoise); this file only says where it is.
//
// It fails, and writes nothing, when a module or package has a licence
// that is not on its list in deploy/notices/, has none that can be
// identified, or has no licence text to print.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const config = join(root, "deploy/notices");
const goLicenses = process.argv[2];
if (!goLicenses) {
  console.error("usage: node scripts/notices.mjs <path to go-licenses>");
  process.exit(2);
}

// What a release is built for (.goreleaser.yaml). Which modules are
// compiled in depends on the platform, so the Go part is every module
// any of them links.
const GO_TARGETS = [
  ["linux", "amd64"],
  ["linux", "arm64"],
  ["darwin", "arm64"],
];

const RULE = "-".repeat(80);
const errors = [];

function acceptedIn(file) {
  return new Set(
    readFileSync(join(config, file), "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "" && !line.startsWith("#")),
  );
}

// Runs a tool and returns what it printed. A tool that is not there, or
// that fails, ends the run with its name and what it said.
function run(command, args, options) {
  try {
    return execFileSync(command, args, {
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
      ...options,
    });
  } catch (error) {
    const tool = [command, ...args.slice(0, 2)].join(" ");
    if (error.code === "ENOENT") {
      console.error(`notices: cannot run ${command}: it is not there`);
    } else {
      console.error(`notices: ${tool} failed (${error.status ?? error.code}):`);
      const said = String(error.stderr ?? "").trim();
      if (said !== "") console.error(said.split("\n").slice(-20).join("\n"));
    }
    process.exit(1);
  }
}

// The files in a directory, not its directories, whose names match.
function filesIn(dir, pattern) {
  return readdirSync(dir)
    .filter((name) => pattern.test(name))
    .sort()
    .map((name) => join(dir, name))
    .filter((path) => statSync(path).isFile());
}

function textOf(path) {
  return readFileSync(path, "utf8").replace(/\r\n/g, "\n").trim();
}

// The texts of the files given, as one. A file with nothing in it is no
// notice at all, so it is an error against the thing it was for, and
// that thing gets no entry.
function textsOf(what, paths) {
  const texts = paths.map(textOf);
  const blank = paths.filter((_, index) => texts[index] === "");
  for (const path of blank) {
    errors.push(`${what}: its licence file ${basename(path)} is empty`);
  }
  return blank.length > 0 ? null : texts.join("\n\n");
}

// The files beside a licence that its terms ask to be passed on with it.
function noticeFilesIn(dir) {
  return filesIn(dir, /^notice/i);
}

// One copy of each text, under everything it covers. Sorted by plain
// code point order so the file is the same wherever it is made.
function render(entries) {
  const byText = new Map();
  for (const { label, text } of entries) {
    if (!byText.has(text)) byText.set(text, []);
    byText.get(text).push(label);
  }
  const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return [...byText]
    .map(([text, labels]) => ({ text, labels: labels.sort(compare) }))
    .sort((a, b) => compare(a.labels[0], b.labels[0]))
    .map(({ text, labels }) => `${RULE}\n${labels.join("\n")}\n\n${text}\n`)
    .join("\n");
}

function goEntries() {
  const accepted = acceptedIn("go-accepted.txt");
  // Keyed by module and licence file: a file that holds several
  // licences comes back as a row for each.
  const found = new Map();
  for (const [goos, goarch] of GO_TARGETS) {
    const rows = run(
      goLicenses,
      [
        "report",
        "./cmd/stoop",
        // Stoop's own packages; this file is about everyone else's.
        "--ignore",
        "github.com/getstoop/stoop",
        "--template",
        join(config, "go-report.tpl"),
      ],
      {
        cwd: root,
        env: { ...process.env, GOOS: goos, GOARCH: goarch, CGO_ENABLED: "0" },
      },
    );
    // Every platform links something; one that seems to link nothing
    // was not looked at.
    if (rows.trim() === "") {
      errors.push(`go-licenses found no Go modules for ${goos}/${goarch}`);
    }
    for (const row of rows.split("\n")) {
      if (row.trim() === "") continue;
      const [name, version, licence, path] = row.split("\t");
      const key = `${name}\t${version}\t${path}`;
      if (!found.has(key)) {
        found.set(key, { name, version, path, licences: new Set() });
      }
      found.get(key).licences.add(licence);
    }
  }

  const goVersion = run("go", ["env", "GOVERSION"], { cwd: root }).trim();
  const goRoot = run("go", ["env", "GOROOT"], { cwd: root }).trim();
  const entries = [];
  const goText = textsOf(`Go ${goVersion}`, [join(goRoot, "LICENSE")]);
  if (goText !== null) {
    entries.push({
      // In every Go program, and no module's to list. Its capital
      // letter puts it first: module paths start in lower case.
      label: `Go's standard library and runtime ${goVersion} [BSD-3-Clause]`,
      text: goText,
    });
  }
  for (const { name, version, path, licences } of found.values()) {
    const ids = [...licences].sort();
    // go-licenses writes "Unknown" for a module it finds no licence
    // file in, or cannot tell the licence of.
    if (ids.includes("Unknown") || !existsSync(path)) {
      errors.push(
        `Go module ${name} ${version}: go-licenses could not identify its licence`,
      );
      continue;
    }
    if (ids.some((id) => !accepted.has(id))) {
      errors.push(
        `Go module ${name} ${version}: licence ${ids.join(", ")} is not in deploy/notices/go-accepted.txt`,
      );
      continue;
    }
    const text = textsOf(`Go module ${name} ${version}`, [
      path,
      ...noticeFilesIn(dirname(path)),
    ]);
    if (text === null) continue;
    entries.push({ label: `${name} ${version} [${ids.join(", ")}]`, text });
  }
  return entries;
}

function npmEntries() {
  const accepted = acceptedIn("npm-accepted.txt");
  // Packages that publish no licence file, and the text to print for
  // each instead.
  const texts = JSON.parse(readFileSync(join(config, "npm-texts.json"), "utf8"));
  const web = join(root, "web");
  // --prod: what the web app is built from, without the tools that
  // build and test it.
  const listed = JSON.parse(
    run("pnpm", ["licenses", "list", "--prod", "--json"], { cwd: web }),
  );
  const entries = [];
  for (const [licence, packages] of Object.entries(listed)) {
    // Every licence an expression names has to be accepted, whether it
    // joins them with AND or OR: a choice that includes one not on the
    // list is for a person to look at.
    const ids = (licence.match(/[^\s()]+/g) ?? []).filter(
      (word) => word !== "AND" && word !== "OR",
    );
    const refused = ids.length === 0 || ids.some((id) => !accepted.has(id));
    for (const { paths } of packages) {
      for (const dir of paths) {
        const { name, version } = JSON.parse(
          readFileSync(join(dir, "package.json"), "utf8"),
        );
        if (refused) {
          errors.push(
            `npm package ${name} ${version}: licence ${licence} is not in deploy/notices/npm-accepted.txt`,
          );
          continue;
        }
        let files = filesIn(dir, /^(licen[cs]e|copying|unlicense)/i);
        if (files.length === 0 && texts[name]) {
          files = [join(config, "npm-texts", texts[name])];
        }
        if (files.length === 0) {
          errors.push(
            `npm package ${name} ${version}: it publishes no licence file, and deploy/notices/npm-texts.json names no text for it`,
          );
          continue;
        }
        const text = textsOf(`npm package ${name} ${version}`, [
          ...files,
          ...noticeFilesIn(dir),
        ]);
        if (text === null) continue;
        entries.push({ label: `${name} ${version} [${licence}]`, text });
      }
    }
  }
  if (entries.length === 0 && errors.length === 0) {
    errors.push("pnpm listed no npm packages at all");
  }
  return entries;
}

const server = goEntries();
const webApp = npmEntries();

if (errors.length > 0) {
  console.error("notices: cannot write the third-party notices:");
  for (const error of errors.sort()) console.error(`  ${error}`);
  console.error("What to do about it: docs/releasing.md → Third-party notices.");
  process.exit(1);
}

const heading = (title) => `${"=".repeat(80)}\n${title}\n${"=".repeat(80)}\n`;

process.stdout.write(`Third-party notices for Stoop

Stoop includes open-source software written by other people. This file
lists it, with the licence texts, in three parts:

  Part 1. The server: the Go modules compiled into the stoop program,
          and Go itself.
  Part 2. The web app: the npm packages it is built from.
  Part 3. The noise-removal model, which has a file of its own.

In parts 1 and 2 each licence text comes after the names and versions of
the software it covers, with the licence in brackets. Software with the
same text shares one copy.

${heading("Part 1. The server")}
${render(server)}
${heading("Part 2. The web app")}
${render(webApp)}
${heading("Part 3. The noise-removal model")}
The model that takes background noise out of a microphone is
DeepFilterNet, compiled to WebAssembly. A server that has it serves its
files under /denoise/, and its notices are with them:

  /denoise/THIRD-PARTY-NOTICES.txt
      the Rust crates compiled into the model, with their licence texts
  /denoise/LICENSE-MIT and /denoise/LICENSE-APACHE
      DeepFilterNet's own licence texts; it is offered under either

A server built without the model has none of these.
`);
