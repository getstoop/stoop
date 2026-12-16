import { randomUUID } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// The dev server only. Vite's static server takes a .gz file in public/
// for a compressed copy of something else and answers with
// `Content-Encoding: gzip` and no type, so a browser would unpack the
// noise-removal model's weights on the way in and the model could not
// read them. This answers for that one file the way the Go server does:
// the bytes as they are, as application/gzip. Without the file (no
// `make denoise-model` yet) it steps aside, and the app's page comes
// back as for any unknown path.
const WEIGHTS = "/denoise/DeepFilterNet3_onnx.tar.gz";

function denoiseWeights(): Plugin {
  const file = fileURLToPath(new URL(`./public${WEIGHTS}`, import.meta.url));
  return {
    name: "stoop-denoise-weights",
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split("?")[0] !== WEIGHTS) return next();
        let size: number;
        try {
          size = statSync(file).size;
        } catch {
          return next();
        }
        response.setHeader("Content-Type", "application/gzip");
        response.setHeader("Content-Length", size);
        response.setHeader("Cache-Control", "no-cache");
        if (request.method === "HEAD") response.end();
        else createReadStream(file).pipe(response);
      });
    },
  };
}

// A fresh id for each production build, compiled into the page and
// written to build-id.txt beside it; the server embeds that file and
// sends the id in the realtime Ready, so a page loaded from an older
// server sees it is out of date (components/RefreshNotice). The dev server
// has none: the page Vite serves is always the current one.
function webBuild(id: string): Plugin {
  return {
    name: "stoop-web-build",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "build-id.txt", source: id });
    },
  };
}

// Connect RPC routes live under /<proto package>.<Service>/<Method>, so
// proxying the "/stoop." prefix covers every API service; /ws is the
// realtime gateway and /livekit the proxied LiveKit signaling socket.
// /files is the one plain-HTTP route the app uses (avatars, space icons
// and attachment bytes); without it the dev server answers those with
// index.html and every uploaded image renders blank.
export default defineConfig(({ command }) => {
  const build = command === "build" ? randomUUID() : "";
  return {
    plugins: [react(), denoiseWeights(), webBuild(build)],
    define: {
      "import.meta.env.STOOP_WEB_BUILD": JSON.stringify(build),
    },
    server: {
      // Pinned: the server's dev proxy (STOOP_DEV_WEB_URL) and the README
      // name this port, so a collision must fail here rather than drift.
      port: 5173,
      strictPort: true,
      proxy: {
        "/stoop.": {
          target: "http://localhost:8091",
          changeOrigin: false,
        },
        "/files": {
          target: "http://localhost:8091",
          changeOrigin: false,
        },
        "/ws": {
          target: "http://localhost:8091",
          ws: true,
        },
        "/livekit": {
          target: "http://localhost:8091",
          ws: true,
        },
      },
    },
  };
});
