.PHONY: dev storybook dev-git-check dev-port-check dev-services dev-services-stop dev-reset dev-flood generate build build-mcp build-web denoise-model denoise-model-check notices notices-check brand lint test e2e migrate-new docker clean mobile-prebuild mobile-ios mobile-ios-provision mobile-android mobile-typecheck mobile-theme mobile-metro mobile-ios-release mobile-android-release mobile-sim mobile-e2e

BINARY := bin/stoop
# The Go hot-reloader, by path: Homebrew ships an unrelated `air` (the R
# language server) that shadows it on PATH, and `make dev` would then run
# the wrong tool and leave Vite proxying to nothing.
AIR := $(shell go env GOPATH)/bin/air
# The tool that finds the licences of the Go modules in the server, for
# `make notices`. A release, by its full version.
GO_LICENSES := github.com/google/go-licenses/v2@v2.0.1

# ---- Development -----------------------------------------------------------

## dev: start Postgres + LiveKit, then run the Go server (hot reload) and Vite
## together. Everything is at http://localhost:8091: the server proxies the web
## app to Vite (STOOP_DEV_WEB_URL), so a browser, the desktop shell and a phone
## all see the live source. Vite itself is pinned to :5173.
dev: dev-git-check dev-port-check dev-services
	@test -x $(AIR) || { echo "make dev: $(AIR) not found; install with: go install github.com/air-verse/air@latest" >&2; exit 1; }
	@echo "make dev: http://localhost:8091 (Go with hot reload; web app live from Vite on :5173)"
	@trap 'kill 0' INT TERM; \
	STOOP_DEV_WEB_URL=http://localhost:5173 $(AIR) & \
	(cd web && pnpm dev) & \
	wait

## storybook: the kit workspace on http://localhost:6006 (dev only; needs no
## server). docs/architecture/design-system.md → What holds it.
storybook:
	cd web && pnpm storybook

## dev-git-check: name what is about to run, and warn when origin/main has
## commits this checkout lacks — work lands by PR, so a checkout left on an
## old branch runs old code with nothing else saying so
dev-git-check:
	@git fetch -q origin 2>/dev/null || true; \
	echo "make dev: running $$(git rev-parse --abbrev-ref HEAD) @ $$(git rev-parse --short HEAD)"; \
	behind=$$(git rev-list --count HEAD..origin/main 2>/dev/null || echo 0); \
	if [ "$$behind" != 0 ]; then \
	  echo "make dev: WARNING: origin/main has $$behind commit(s) this checkout lacks; git switch main && git pull to run what has landed" >&2; \
	fi

## dev-port-check: refuse to start if something already holds the server port
## or Vite's — a stale bin/stoop on 8091 would take the traffic instead of
## air's build, and another Vite on 5173 would be what the proxy serves
dev-port-check:
	@for port in 8091 5173; do \
	  if lsof -nP -iTCP:$$port -sTCP:LISTEN >/dev/null 2>&1; then \
	    echo "make dev: port $$port is already in use:" >&2; \
	    lsof -nP -iTCP:$$port -sTCP:LISTEN >&2; \
	    echo "stop it first (kill <PID>), then rerun make dev" >&2; \
	    exit 1; \
	  fi; \
	done

## dev-services: start the dev dependencies — Postgres in Docker, LiveKit on the host network
dev-services:
	docker compose -f deploy/docker-compose.dev.yml up -d --wait
	scripts/dev-livekit.sh start

## dev-services-stop: stop them
dev-services-stop:
	scripts/dev-livekit.sh stop
	docker compose -f deploy/docker-compose.dev.yml down

## dev-reset: wipe the dev database; seed the fixed cast (password1) in "The Stoop" and "Basement Arcade"
dev-reset:
	node scripts/dev-reset.mjs

## dev-flood: fill a space with generated messages, e.g. make dev-flood count=20000 space="The Stoop"
dev-flood:
	node scripts/dev-flood.mjs --space "$(or $(space),The Stoop)" --count $(or $(count),5000) --days $(or $(days),60)

# ---- Code generation -------------------------------------------------------

## generate: regenerate protobuf (Go + TS) and sqlc code; output is committed
generate:
	buf lint
	buf generate
	sqlc generate

# ---- Build -----------------------------------------------------------------

## build-web: build the SPA and stage it for go:embed. The tracked .gitkeep
## is restored so `all:dist` always matches something on a fresh checkout
## (CI's lint and cross-compile jobs never build the web app).
build-web:
	cd web && pnpm install --frozen-lockfile && pnpm build
	rm -rf internal/webui/dist
	cp -R web/dist internal/webui/dist
	touch internal/webui/dist/.gitkeep

## build: produce the single self-contained server binary
build: build-web
	CGO_ENABLED=0 go build -trimpath -o $(BINARY) ./cmd/stoop

## build-mcp: build stoop-mcp, the MCP program that calls a Stoop server's
## API with a token (docs/architecture/mcp.md). Not part of a release yet.
build-mcp:
	CGO_ENABLED=0 go build -trimpath -o bin/stoop-mcp ./cmd/stoop-mcp

## denoise-model: build the noise-removal model's files (WebAssembly binary,
## its glue, the weights, upstream's licences, the notices for the crates in
## the binary) into web/public/denoise from the pins in
## deploy/Dockerfile.denoise. Needs Docker and nothing else; the
## output is gitignored. A build without it works and has no noise removal;
## run it before `make build` to embed the files
## (docs/architecture/voice.md → The noise-removal model). It builds into
## tmp/ and swaps the result in, so a build that fails (no network, say)
## leaves the files already there alone.
denoise-model:
	rm -rf tmp/denoise-model
	docker build --output type=local,dest=tmp/denoise-model -f deploy/Dockerfile.denoise deploy/notices/model
	rm -rf web/public/denoise
	mv tmp/denoise-model web/public/denoise
	@ls -l web/public/denoise

## denoise-model-check: fail unless the web build staged for embedding
## (make build-web) holds every one of the model's files. CI and the
## release build run it; a local build may go without them.
denoise-model-check:
	@for file in df_bg.wasm df.js DeepFilterNet3_onnx.tar.gz LICENSE-MIT LICENSE-APACHE THIRD-PARTY-NOTICES.txt; do \
	  test -s internal/webui/dist/denoise/$$file || { echo "make denoise-model-check: internal/webui/dist/denoise/$$file is missing; run make denoise-model, then make build" >&2; exit 1; }; \
	done

## notices: write the third-party notices a release ships, for the Go
## modules in the server and the npm packages in the web app, to
## web/public/THIRD-PARTY-NOTICES.txt (gitignored); the next `make build`
## embeds it and the server answers /THIRD-PARTY-NOTICES.txt with it. It
## fails on a licence that is not on the lists in deploy/notices/
## (docs/releasing.md → Third-party notices). CI and the release build run
## it; a local build may go without, and `make build` never runs it. The
## model's own notices come from `make denoise-model`.
notices:
	GOBIN=$(CURDIR)/tmp/bin go install $(GO_LICENSES)
	cd web && pnpm install --frozen-lockfile
	node scripts/notices.mjs tmp/bin/go-licenses > tmp/THIRD-PARTY-NOTICES.txt
	mv tmp/THIRD-PARTY-NOTICES.txt web/public/THIRD-PARTY-NOTICES.txt
	@ls -l web/public/THIRD-PARTY-NOTICES.txt

## notices-check: fail unless the web build staged for embedding holds
## the notices file with all three of its parts. CI and the release build
## run it beside denoise-model-check, which answers for the model's own.
notices-check:
	@for part in "Part 1. The server" "Part 2. The web app" "Part 3. The noise-removal model"; do \
	  grep -qx "$$part" internal/webui/dist/THIRD-PARTY-NOTICES.txt 2>/dev/null || { echo "make notices-check: internal/webui/dist/THIRD-PARTY-NOTICES.txt is missing or lacks \"$$part\"; run make notices, then make build" >&2; exit 1; }; \
	done

## brand: cut the web icon set and brand/dist from brand/masters
## (docs/brand.md). Needs web/node_modules; the .icns step needs macOS.
brand:
	node brand/build.mjs

# ---- Quality ---------------------------------------------------------------

lint:
	golangci-lint run
	golangci-lint run --config .golangci-names.yml --new-from-merge-base origin/main
	scripts/compose-check.sh
	cd web && pnpm lint && pnpm typecheck && pnpm check:themes && pnpm check:styles && pnpm check:tsx-styles && pnpm check:fields && pnpm check:core && pnpm check:mobile-theme
	$(MAKE) mobile-typecheck

test:
	go test -timeout 20m ./...
	cd web && pnpm test

## e2e: browser suite on a throwaway instance (scripts/e2e-scratch.sh): a
## fresh database, its own server on :8092 and its own storage, so the dev
## server and its data are untouched. make e2e specs="replies edits" runs a subset.
e2e: build
	scripts/e2e-scratch.sh $(specs)

# ---- Database --------------------------------------------------------------

## migrate-new: create a new migration file, e.g. make migrate-new name=add_invites
migrate-new:
	goose -dir internal/db/migrations create $(name) sql

# ---- Phone app -------------------------------------------------------------
# mobile/ (README there). Kept out of test and build: they need Xcode or
# the Android SDK. Lint typechecks it, which needs only Node: it shares
# web/src/core and web/src/gen as source. The native compile runs in
# GitHub Actions by hand (.github/workflows/mobile-native.yml).

## mobile-prebuild: regenerate mobile/ios and mobile/android from app.json
## (both are generated and gitignored)
mobile-prebuild:
	cd mobile && pnpm install --frozen-lockfile && pnpm exec expo prebuild --clean

## mobile-ios: build the development build onto a connected iPhone and start Metro
mobile-ios:
	cd mobile && pnpm install --frozen-lockfile && pnpm exec expo run:ios --device

## mobile-ios-provision: one signed build that lets Xcode update the
## provisioning profile, for when mobile-ios fails with "Provisioning
## Profile ... doesn't support the App Groups capability" (once per team
## and bundle ID; needs STOOP_APPLE_TEAM_ID, mobile/README.md → Signing for iOS)
mobile-ios-provision:
	cd mobile/ios && xcodebuild -workspace Stoop.xcworkspace -scheme Stoop \
		-destination 'generic/platform=iOS' \
		-allowProvisioningUpdates -allowProvisioningDeviceRegistration build

## mobile-android: the same for a connected Android phone (USB debugging on)
mobile-android:
	cd mobile && pnpm install --frozen-lockfile && pnpm exec expo run:android --device

## mobile-metro: start Metro for a development build already on the phone
## (no native rebuild)
mobile-metro:
	cd mobile && pnpm install --frozen-lockfile && pnpm start

## mobile-theme: regenerate mobile/src/theme/generated.ts from web's themes,
## tokens and Markdown values (scripts/gen-mobile-theme.mjs); lint fails
## when it is out of date
mobile-theme:
	node scripts/gen-mobile-theme.mjs

## mobile-typecheck: tsc over mobile/, with the web code it shares
## (web/src/core, web/src/gen); part of lint. Installs web too: the app's
## unit tests take Vitest's types from there.
mobile-typecheck:
	cd web && pnpm install --frozen-lockfile --silent
	cd mobile && pnpm install --frozen-lockfile --silent && pnpm exec tsc --noEmit

## mobile-ios-release: a release build onto a connected iPhone, with its
## JavaScript inside and no Metro, to judge speed and motion as shipped. It
## replaces the development build on the phone; make mobile-ios puts that back
mobile-ios-release:
	cd mobile && pnpm install --frozen-lockfile && pnpm exec expo run:ios --configuration Release --device --no-bundler

## mobile-android-release: the same for a connected Android phone (USB
## debugging on). An Android release build refuses plain HTTP, so this one
## is generated with STOOP_ANDROID_CLEARTEXT=1 (mobile/app.config.js) to
## reach the dev server; make mobile-prebuild takes that out again
mobile-android-release:
	cd mobile && pnpm install --frozen-lockfile && \
		STOOP_ANDROID_CLEARTEXT=1 pnpm exec expo prebuild --platform android --no-install && \
		pnpm exec expo run:android --variant release --device --no-bundler

## mobile-sim: a release build onto the iPhone simulator, for the flows
mobile-sim:
	cd mobile && pnpm install --frozen-lockfile && pnpm exec expo run:ios --configuration Release --device "$(or $(sim),iPhone 16)" --no-bundler

## mobile-e2e: the Maestro flows on a throwaway instance (scripts/mobile-e2e.sh);
## make mobile-e2e flows=mobile/e2e/sign-in.yaml runs one
mobile-e2e:
	scripts/mobile-e2e.sh $(flows)

# ---- Docker ----------------------------------------------------------------

## docker: a local image. The model's files are built first, so the image
## has them as a release does.
docker: denoise-model
	docker build -f deploy/Dockerfile -t stoop:dev .

clean:
	rm -rf bin web/dist
	rm -rf internal/webui/dist && mkdir -p internal/webui/dist && touch internal/webui/dist/.gitkeep
