import { defineConfig, type Plugin } from "vite";
import { existsSync, mkdirSync, readdirSync, copyFileSync, createReadStream } from "node:fs";
import { resolve, join, extname } from "node:path";
import { LOCALE_SOURCES, localeSource, parseLocaleId } from "./scripts/locale-tables.mjs";

// ───────────────────────────────────────────────────────────────────────────────
// THE one and only place the shared sound folder is declared.
// The 29 WAVs live in the macOS app and are NOT duplicated in the repo; when they
// move to `shared/sounds/`, change this single line.
export const SOUNDS_DIR = resolve(__dirname, "../NotchBuddy/Resources/sounds");
// ───────────────────────────────────────────────────────────────────────────────

/**
 * Serves SOUNDS_DIR at /sounds/*.wav in dev, and copies it into dist/sounds on build.
 * Keeps the WAVs out of windows/ while still shipping them inside the installer.
 */
function sharedSounds(): Plugin {
  const prefix = "/sounds/";
  return {
    name: "peika-shared-sounds",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith(prefix)) return next();
        const name = decodeURIComponent(req.url.slice(prefix.length).split("?")[0]);
        if (name.includes("/") || name.includes("\\") || extname(name) !== ".wav") return next();
        const file = join(SOUNDS_DIR, name);
        if (!existsSync(file)) return next();
        res.setHeader("Content-Type", "audio/wav");
        createReadStream(file).pipe(res);
      });
    },
    closeBundle() {
      const out = resolve(__dirname, "dist/sounds");
      if (!existsSync(SOUNDS_DIR)) {
        this.warn(`sounds not found at ${SOUNDS_DIR} — the build will ship without audio`);
        return;
      }
      mkdirSync(out, { recursive: true });
      for (const f of readdirSync(SOUNDS_DIR)) {
        if (extname(f) === ".wav") copyFileSync(join(SOUNDS_DIR, f), join(out, f));
      }
    },
  };
}

/**
 * Home's hand control (src/hand/camera.ts): the hand model, kept in the
 * repo, and the runtime it needs, from the installed package. Served at /hand/*
 * in dev and copied into dist/hand on build, so nothing is fetched at run time.
 */
const HAND_WASM = resolve(__dirname, "node_modules/@mediapipe/tasks-vision/wasm");
const HAND_FILES: Readonly<Record<string, { from: string; type: string }>> = {
  "vision_wasm_internal.js": { from: HAND_WASM, type: "text/javascript" },
  "vision_wasm_internal.wasm": { from: HAND_WASM, type: "application/wasm" },
  "hand_landmarker.task": { from: resolve(__dirname, "assets/hand"), type: "application/octet-stream" },
  // Apache 2.0 asks for a copy beside what it covers.
  LICENSE: { from: resolve(__dirname, "assets/hand"), type: "text/plain" },
};
function handFiles(): Plugin {
  const prefix = "/hand/";
  return {
    name: "peika-hand-files",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = req.url?.startsWith(prefix) ? req.url.slice(prefix.length).split("?")[0] : "";
        if (!Object.hasOwn(HAND_FILES, name)) return next();
        const { from, type } = HAND_FILES[name];
        res.setHeader("Content-Type", type);
        createReadStream(join(from, name)).pipe(res);
      });
    },
    // A build without them would ship a button that does nothing: copyFileSync throws when one is missing.
    closeBundle() {
      const out = resolve(__dirname, "dist/hand");
      mkdirSync(out, { recursive: true });
      for (const [name, { from }] of Object.entries(HAND_FILES)) copyFileSync(join(from, name), join(out, name));
    },
  };
}

/**
 * `virtual:peika-locale/<kind>/<code>`: one language's strings, cut from the
 * shared tables (scripts/locale-tables.mjs). Imported with `import()`, each
 * becomes its own chunk, so a window reads only the language it shows.
 */
function localeTables(): Plugin {
  return {
    name: "peika-locale-tables",
    resolveId(id) {
      return parseLocaleId(id) ? `\0${id}` : null;
    },
    load(id) {
      if (!id.startsWith("\0")) return null;
      const parsed = parseLocaleId(id.slice(1));
      if (!parsed) return null;
      for (const file of LOCALE_SOURCES[parsed.kind as keyof typeof LOCALE_SOURCES]) this.addWatchFile(file);
      return localeSource(parsed.kind, parsed.code);
    },
  };
}

export default defineConfig({
  plugins: [sharedSounds(), handFiles(), localeTables()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: "127.0.0.1",
    // Cargo writes and locks files under target/ while Vite starts; watching them
    // crashes Vite on Windows with EBUSY. Tauri watches src-tauri/ itself.
    watch: { ignored: ["**/target/**", "**/src-tauri/**"] },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "chrome110",
    minify: "esbuild",
    sourcemap: false,
    emptyOutDir: true,
    rollupOptions: {
      input: {
        island: resolve(__dirname, "index.html"),
        toast: resolve(__dirname, "toast.html"),
        capture: resolve(__dirname, "capture.html"),
        pill: resolve(__dirname, "pill.html"),
        request: resolve(__dirname, "request.html"),
      },
    },
  },
});
