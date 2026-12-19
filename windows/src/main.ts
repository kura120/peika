// Entry point of the island's page: asks which theme this run loads, then
// loads that start only (boot-choice.ts). Classic is boot-classic.ts, Plain is
// boot-plain.ts. Choosing another theme in Settings loads the page again
// (src-tauri/src/theme.rs).

import { Bridge, type BootInfo } from "./core/bridge";
import { chooseStart } from "./boot-choice";

void chooseStart<BootInfo>({
  boot: () => Bridge.boot(),
  classic: () => import("./boot-classic"),
  plain: () => import("./boot-plain"),
  clear: () => {
    document.getElementById("root")?.replaceChildren();
    document.documentElement.classList.remove("plain");
  },
  failed: () => Bridge.themeFailed(),
});
