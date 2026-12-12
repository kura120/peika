# Peika prototype on the desktop

The design prototype (`dev/proto.html`) in a real window over your own desktop,
to feel it where it will live. Design and interactivity only: none of the app
runs. It is its own small Tauri binary (`peika-proto`, identifier
`dev.kura120.peika.proto`), so it never meets an installed Peika: no hooks, no
settings, no single instance, its own WebView2 data.

## Run it

```
cd windows
npm run proto:desktop
```

It starts Vite on port 5212 (or reuses one already serving the prototype there;
the browser's server on 5211 is left alone), builds the shell and opens the
window. Edits to the prototype reload in it as in the browser. With
`PEIKA_PROTO_DEBUG=1` set, the shell prints every shape the page reports.

Quit with **Ctrl+Alt+Q** in the window (click the bar first), **Quit
prototype** in the tray icon's menu, or **Ctrl+C** in the terminal.

## How it works

- One transparent, borderless, always-on-top window covers the primary
  monitor's work area; the taskbar stays usable.
- `dev/proto/desktop.ts`, inert in a browser, hides the fake wallpaper, shows
  the 1440 × 900 stage fitted to the screen (times Settings → General → Size,
  kept in localStorage) with its top edge on the screen's, centred, and
  reports what takes the mouse (the bar, its pills, menus, the request, the dev
  panel) whenever the DOM changes or a transition ends. Nothing runs per frame.
- A cursor poll in Rust (as `src-tauri/src/island.rs`) makes the window
  click-through everywhere else. Near the bar, where the page then hears no
  pointer events, the poll sends it the cursor (a `cursor` event, only when it
  moves) for the bar's rim light. While Home, a request or the Quiet video is up,
  the whole window takes the mouse, as their scrims do.
- Clicking the bar gives the window the keyboard: typing and Ctrl K work there.
  Ctrl K is not a global shortcut; it only reaches the prototype once it has
  the keyboard.
- Files dragged from Explorer reach the bar's drop target: while the button is
  held near the bar the window takes the mouse, the same trick as the island
  (click-through windows are invisible to OLE). Elsewhere on the screen drops
  go to whatever is under them.

## Limits

- Primary monitor only, laid out when the window opens: plugging, moving or
  rescaling a monitor needs a restart.
- The stage is 1440 × 900 logical pixels: on a smaller work area (for example
  1920 × 1080 at 125 %), Home's bottom or sides are cut off.
- The `` ` `` dev panel works, but its "compare" overlays assume the browser's
  fitted stage.
