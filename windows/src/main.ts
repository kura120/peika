// Entry point of the island's page: the Plain theme's start (boot-plain.ts),
// loaded by a dynamic import so a start that fails to load is caught like one
// that throws (boot-choice.ts).

import "./start-failed.css";
import { Bridge, type BootInfo } from "./core/bridge";
import { chooseStart } from "./boot-choice";
import { t } from "./i18n/i18n";

void chooseStart<BootInfo>({
  boot: () => Bridge.boot(),
  plain: () => import("./boot-plain"),
  clear: () => {
    document.getElementById("root")?.replaceChildren();
    document.documentElement.classList.remove("plain");
  },
  failed: () => Bridge.themeFailed(),
  showFailed: () => {
    const root = document.getElementById("root");
    if (!root) return;
    const line = document.createElement("div");
    line.className = "start-failed";
    const words = document.createElement("span");
    words.textContent = t("Koro could not start.");
    const again = document.createElement("button");
    again.type = "button";
    again.textContent = t("Try again");
    again.addEventListener("click", () => location.reload());
    line.append(words, again);
    root.replaceChildren(line);
    // The window lets the mouse through but where the page says: the line is the one place that takes it.
    void Bridge.setCollapsed(false).then(() => {
      const box = line.getBoundingClientRect();
      return Bridge.setIslandAreas([[box.left, box.top, box.width, box.height]]);
    });
  },
});
