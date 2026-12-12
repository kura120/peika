// `npm run proto:desktop`: the design prototype in a desktop window over the
// real desktop. Starts Vite on 5212 (or reuses one already serving the
// prototype there), builds the shell, runs it, and stops what it started when
// the window quits or on Ctrl+C.
// `npm run glass:desktop` (`--page glass`): the same window on the Peika glass
// test page (dev/glass.html) instead; the shell is told by PEIKA_PROTO_PAGE.

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const PORT = 5212; // proto-shell/tauri.conf.json, build.devUrl
const PAGES = {
  proto: { path: "dev/proto.html", marker: "proto/main.ts", name: "proto:desktop" },
  glass: { path: "dev/glass.html", marker: "glass.ts", name: "glass:desktop" },
};
const at = process.argv.indexOf("--page");
const choice = at >= 0 ? process.argv[at + 1] : "proto";
if (!Object.hasOwn(PAGES, choice)) {
  console.error(`run.mjs: --page is ${Object.keys(PAGES).join(" or ")}, not ${choice}`);
  process.exit(2);
}
const PAGE = PAGES[choice];
const URL = `http://127.0.0.1:${PORT}/${PAGE.path}`;
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const exe = join(root, "target", "debug", process.platform === "win32" ? "peika-proto.exe" : "peika-proto");

async function serving() {
  try {
    const res = await fetch(URL, { signal: AbortSignal.timeout(1500) });
    return res.ok && (await res.text()).includes(PAGE.marker);
  } catch {
    return false;
  }
}

let vite = null;
let shell = null;
function stop(code) {
  if (shell && shell.exitCode === null) shell.kill();
  if (vite && vite.exitCode === null) vite.kill();
  process.exit(code);
}
process.on("SIGINT", () => stop(0));
process.on("SIGTERM", () => stop(0));

if (await serving()) {
  console.log(`${PAGE.name}: reusing the Vite server on ${PORT}`);
} else {
  console.log(`${PAGE.name}: starting Vite on ${PORT}`);
  vite = spawn(process.execPath, [join(root, "node_modules", "vite", "bin", "vite.js"), "--port", String(PORT), "--strictPort"], {
    cwd: root,
    stdio: ["ignore", "inherit", "inherit"],
  });
  vite.on("exit", (code) => {
    if (shell?.exitCode === null) console.error(`${PAGE.name}: Vite stopped (${code})`);
    stop(code ?? 1);
  });
  const until = Date.now() + 30_000;
  while (!(await serving())) {
    if (Date.now() > until || vite.exitCode !== null) {
      console.error(`${PAGE.name}: nothing serves ${URL} (is port ${PORT} taken by something else?)`);
      stop(1);
    }
    await new Promise((r) => setTimeout(r, 300));
  }
}

console.log(`${PAGE.name}: building the shell (cargo build -p peika-proto-shell)`);
const build = spawnSync("cargo", ["build", "-p", "peika-proto-shell"], { cwd: root, stdio: "inherit" });
if (build.status !== 0 || !existsSync(exe)) stop(build.status || 1);

console.log(`${PAGE.name}: running. Quit: Ctrl+Alt+Q in the window, the tray icon, or Ctrl+C here.`);
shell = spawn(exe, [], { cwd: root, stdio: "inherit", env: { ...process.env, PEIKA_PROTO_PAGE: choice } });
shell.on("exit", (code) => stop(code ?? 0));
