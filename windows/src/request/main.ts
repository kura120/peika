// The request window's page. Fixed, and not a theme: it draws what waits for the
// user and sends back the user's click, and nothing else. The other end is
// src-tauri/src/kernel/request_window.rs.

import { api, inPeika } from "./api";
import { mountRequest } from "./view";

const root = document.getElementById("request");
if (root !== null && inPeika()) {
  const view = mountRequest(root, api);
  // Listening first, so that a nudge sent meanwhile is not lost. Then it draws,
  // and only then says that it is ready.
  void (async () => {
    await api.onNudge(() => view.nudge());
    await view.refresh();
    await api.ready();
  })().catch(() => {
    // It never says it is ready, and Peika sees that by itself.
  });
}
