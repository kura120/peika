# Changelog

## Unreleased

- **Requests and notification cards in the Peika glass look** (Windows and Linux, not yet shown in the app): the request window is restyled as the prototype's glass card and answers exactly as before, with the focus on the window and not a button, Enter doing nothing until you tab to a button, and Esc closing as "Later"; it draws a risk chip, the scope of "Always" and a note box with a no only when a request carries them (new optional `risk`, `scope` and `canNote` on the contract's request, which no host fills yet). The theme's Needs you bar shows who asks and what with Review, a queue with arrows and a count, and "N more waiting"; cards for an agent that finished or failed, a timer that ended and a new mail card drop in under the bar, stack three at a time with "+N more", group by source, pause under the pointer and leave by themselves, the close button or a flick, never over a request and not in Quiet. Nothing here allows anything: Review only opens the window.
- **A test page for the Peika glass look** (development only, nothing in the app changes): `windows/dev/glass.html` shows the new theme as ported so far, on fake data over a plain desktop, with the prototype's dev panel (`` ` `` or Ctrl+`` ` ``): buttons grouped by part (for now the bar at rest: resting, running or not, something waiting, typing, the menu and Capabilities, Quiet, hidden, the small form and its wake), the theme, motion, language and text size, and a frame count that shows 0 while the bar is still. `npm run glass:desktop` opens it as a transparent window over the desktop. `dev/bar-preview.html` points to it and folds its old-look scenes under "Before glass (old look)".
- **An interactive prototype of Peika glass** (development only, nothing in the app changes): `windows/dev/proto.html` shows every screen of the new design with fake data and real interaction: the bar with its typing box, suggestions, menu and small form; Listening, Thinking and Done; Home; Settings; requests and notification cards; a session's detail and Chats; the start-up and Peika's own sounds, synthesized in code. `npm run proto:desktop` runs it as a transparent window over the desktop (a separate program, `windows/proto-shell`, that touches none of Peika's data). The agent logos are drawn from Simple Icons paths (CC0) and stay their owners' trademarks. It is the reference the app's new theme is built from.
- **The new bar at rest** (Windows and Linux, not yet shown in the app): in the Peika glass theme the closed bar is now the prototype's: a 500 px pill with Peika's orb, "Ask Peika anything" and Ctrl K, with "···" on hover and a rim that lights up near the pointer. Typing opens suggestions (start a timer, stop a job, play or pause, Open Home, Settings, a session, Ask an agent, Ask Peika), run with the arrows and Enter; nothing is sent until Enter or a click. "···" opens a menu with Quiet, Capabilities (a flyout to turn seeing, hearing and control on or off), Open Home, Settings and Hide Peika for 1 hour, with Undo. Under the pill a chip says what runs or who waits (a request or an agent's question) and opens Home; the bar itself stays calm while something waits. After a minute with nothing to do (the pointer near the bar counts as use) the bar shrinks to a small grey dot with the count of running agents and colours up as it wakes; in Quiet only a dim dot is left. Ctrl K at rest now puts the caret in the bar. The theme's text is Inter, and the orb is drawn as in the design (its glow and inner light). Nothing moves, and no frame is drawn, while the bar is still.
- **Listening, Thinking and Done in the new bar's theme** (Windows and Linux, not yet shown in the app): in the Peika glass theme an ask now has the prototype's three faces. Listening grows out of the bar with the orb, your words as they come (the last few pale until they are sure) and a wave that follows your voice; when the voice pauses it says "Sending in a moment" with Send now (or Enter) and Cancel, and "I didn't catch that" offers Try again (V). Thinking shows what you said, the steps in order as they happen, where it goes (here or an agent) and Stop. Done shows the answer or the timer it set, with Undo, All timers, Ask a follow-up and Copy (to the clipboard, on your click), and folds back into the bar after a few seconds (3 to 15, 6 by default), held while the pointer or the keyboard is on it. Nothing is sent on a timer of the theme's own: only Enter, a click or the voice's own pause. Strings in the ten languages; nothing moves, and no frame is drawn, once Done has folded away. The real app does not feed an ask to the theme yet; `dev/glass.html` shows every face.
- **Peika's orb in the new bar's theme** (Windows and Linux, not yet shown in the app): the dot of the bar and of Home, and the Talk button, are now Peika's orb, drawn in code with five states: resting, listening (two teal rings that follow the voice), thinking (a violet arc turning), needs you (warm amber, pink and gold, with a warm rim on the bar) and quiet (dim, no glow). It draws once on a change and runs a frame loop only while listening or thinking on a visible page; with reduced motion nothing moves and the state shows by colour. Nothing in the running app changes until the theme is switched on; `dev/bar-preview.html?orb` shows the five states.
- **Peika glass replaces Enamel in the new bar's theme** (Windows and Linux, not yet shown in the app): the theme's bar, Home and panels are drawn as dark frosted glass with a thin rim of light, in code, with no blur of the desktop and no ornament; the engraving and the rosettes are gone, which also saves their image in memory. The theme is dark only: in Quick controls, Light stays listed and says "Not available in this look" (in all ten languages) and Follow acts as Dark. Nothing in the running app changes until the theme is switched on.
- **A real host for the plain theme** (Windows and Linux, development only): the plain theme's page gets a host that reads the kernel's sessions and requests once, follows their events, and says "not available" for everything else. Nothing in the app uses it yet, so nothing looks different; a development page, `dev/host-preview.html`, shows the bar over it with a fake kernel.
- **Voice goes through the kernel's guard** (Windows and Linux): Peika now knows a spoken command from a click. Sending a chat message, denying a request and answering a question by voice are confirmed by a click on a toast that Peika's own code shows with the exact words, and nothing else can answer that toast. Voice still cannot allow a permission.
- **Only the toasts' window answers a toast** (Windows and Linux): a Yes/No answer is now taken only from the toasts' own window, and a page can no longer show, ask or dismiss a toast under an id of the form `confirm-<n>`, which Peika keeps for its own confirmations. Nothing looks different; an ignored call writes one fixed line in the log.
- **Chat goes through the kernel's guard** (Windows and Linux): sending a message, stopping, starting over, opening or deleting a saved conversation now go through one guarded entry in Rust, and only the island's chat view may use it; another window of Peika cannot send a message or change the chat. Nothing looks different, and voice still shows the exact words and sends only after your click.
- **Requests in their own window** (Windows and Linux): a permission request or a question now comes up in Peika's small request window under the island, always on top, instead of as a card in the island; it does not take the keyboard from what you are typing in (on Windows `Ctrl+Alt+A` gives it the keyboard). The compact island shows a quiet line, "Waiting in Peika's window: 1", opens nothing, and plays the request's sound once. A request too long for the window to show whole (a big command or edit, a question its options cannot answer) still comes up as the island's card, as before. If the window fails for a request it took (it stops answering, or is not shown within 3 s), the card comes up in the island at once, with no second sound; if the island cannot take it either, the terminal asks. Each request is answered only where it is shown. A new setting, "Requests in their own window" in Settings → General beside "Quiet over fullscreen apps", is on by default; off, every new request comes up in the island's card exactly as before.
- **"Connect" instead of "hooks"** (Windows and Linux): the Claude Code page, the pills and the messages after an install of the other coding agents now say "connect" and "connected" instead of "hooks", in all ten languages ("Connect Claude Code…", "Claude Code is connected.", "Connected" / "Not connected"). Only words changed: nothing about what is written, backed up or asked for confirmation. A new test fails the build if an inside word of Peika (hook, kernel, shell, capability, manifest, tier, MCP, pipe) comes back into a text of the app.
- **Flow: clean-up and translation by a model** (Windows), both off by default. In Settings → Flow dictation, "Clean up with a model" removes hesitations and spoken corrections ("at 3, no, at 4" becomes "at 4") before the words are pasted, and "Translate into" pastes whatever you said in the language you choose. The words as heard (text only, never the audio) go to one provider, the chat's or the one you pick under "Ask this provider" (Anthropic, OpenAI, Google, OpenRouter, NVIDIA, Ollama, LM Studio or your own server, with the key or address you already set), and Settings says so next to the switches. While it works the pill says "Cleaning up…"; after four seconds, on any error, or if the answer does not look like your words rewritten, they are pasted as heard and the pill says why.
- **Flow dictation: snippets and a style per app** (Windows): say a phrase you chose ("my address") and Peika pastes the whole text, alone or inside a sentence; snippets are set aside first and put back last, so replacements, the dictionary and styles never change them. The words are also written by the app in front when you press the key: As said (code editors, terminals, AI chats: only your snippets, replacements and dictionary), Clean (the default: no "um" or "uh", a capital, a full stop) or Sentences (mail: every sentence capitalised and closed). The built-in list can be overridden per program in Settings → Flow dictation → Styles. Local rules only; the program's name is read from the window and never kept or logged.
- **Flow history and statistics** (Windows): Settings → Flow dictation has two new pages. History lists the last 500 things you dictated, newest first, with the time, the program it went to and a Copy button, and can be emptied; Statistics shows today's dictations and words, your words per minute, the days in a row you dictated and a chart of the last 14 days. Only the text is kept (never the sound), on this computer, in `%LOCALAPPDATA%\Peika\flow`. The numbers of each day are kept apart from the texts, so they survive emptying the history, and turning "Keep a history of what you dictate" off keeps no text at all.
- **Flow dictation** (Windows), the first part: hold Right Ctrl (or Right Alt or Right Shift) anywhere, speak, let go, and the words are pasted where your cursor is, in the window that was in front when you pressed. Tap the key twice to go hands-free until the next tap, and `Esc` or another key while holding cancels. A small pill at the bottom of the screen shows Peika and the level of your voice, takes no focus, and has ✕ and ✓ in hands-free. It is off until you turn it on in Settings → Flow dictation, which also holds your replacements ("cloud code" becomes "Claude Code") and your dictionary of spellings; it writes down what you say with the speech engine already in Settings → Voice. Nothing is recorded. The keyboard hook that sees the key exists only while Flow is on and keeps only the state of the chosen key, plus "Esc" or "another key" while a dictation is under way, never which. The words go through the clipboard (kept out of its history) and the old text is put back after about 300 ms; when an elevated window refuses Ctrl+V, they stay on the clipboard and the pill says so. Per-app styles, snippets, history and statistics, and clean-up or translation by a model come later.
- **A microphone in the chat** (Windows): a button beside send in the chat's field. Click it, say what you want, click again: the words appear after what you typed as you say them, and the field is yours to edit; nothing is sent until you press send. Esc cancels and keeps what you had typed, leaving the chat or closing the island finishes it. Without the speech engine installed, the chat says so and points to Settings → Voice. It writes the speech down on your machine, nothing is recorded, and "OK Peika" stands aside while it listens.
- **A lighter island while Peika sleeps** (Windows and Linux): when the only thing moving is a slow loop (the sleeping Peika breathing and its z's, the sweat of a rate limit, the little Peikas wandering), the island now draws about 30 frames a second instead of one per screen refresh (60 to 240 Hz), and stops its loop while its page is not visible. Anything quick, such as opening, a hop, a dance or the bounce of a request, still draws every frame. In a browser test the page used about a fifth of the CPU it did before.
- **While you were away** (Windows): when you come back after ten minutes or more (Settings → General, 0 turns it off), the island tells in one card which sessions finished, which stopped on an error and which asked for you, and whether that request is still waiting or went back to its terminal. Each line opens its pill. Peika keeps only names and states, forgets them once you are seen back, and asks Windows how long the keyboard and mouse have been idle only every 30 seconds and only while something has happened since you were last at the computer. Linux has no idle time here, so no card.
- **Quiet over fullscreen apps** (Windows): while a game, a video or a presentation is fullscreen in front (Windows' own "busy" state, asked only when an alert is about to come up), a finished or failed session no longer opens the island or plays its sound; its pill gets the badge instead. Permission requests and questions still come up, since an agent is waiting. On by default, with a switch in Settings → General. Linux has no such signal and behaves as before.
- **Always allow, remembered by Claude Code itself** (Windows and Linux): when Claude Code suggests an allow rule for a request ("Bash(npm test:*)"), its card has a third button, Always, between Deny and Allow, and a line saying which rule it would add. The click is answered as an allow that hands Claude Code its own suggested rule back (`updatedPermissions`), and Claude Code saves it where it chose, as its terminal's "don't ask again" does. Peika stores nothing and never adds a rule of its own: a mode change or a directory in the suggestions is not passed on. Always waits out the same 600 ms click guard as the other two, and is not offered to Codex, Copilot CLI or Muse Code.
- **See the edit before allowing it** (Windows and Linux): when Claude Code asks to run Edit, MultiEdit or Write, the permission card shows the first three changed lines under the file, in red and green, with the same +N −M the ticker shows once it is done. "Show all" opens a few more and scrolls through the rest, and the island grows to fit the card. Other tools keep their one line. The relay passes on only the first 2 000 characters of each edit text before it happens, so a longer one is marked "…" and its counts are of the part seen.
- **Several sessions behind one pill** (Windows and Linux), as on the Mac: two Claude Code sessions in two folders under VS Code (or Cursor) used to share one pill, and the first to end wiped the card, the steps and the diffs the other was still filling. Now the pill remembers each session. One ending takes only its own diffs, the card and "Open terminal" follow the session heard last, and the pill goes back to idle only when the last one ends. A session that never says goodbye (a killed terminal) is forgotten after 12 hours of silence.
- **Settings opens on the right page** (Windows and Linux): the "Settings…" link on an integration with nothing connected opens Integrations, on an agent whose hooks are not installed opens Agents (Claude Code's own page for Claude Code), and on an AI provider without a key opens Chat providers (Claude API for Anthropic) in the Peika window, instead of the first page.
- Lighter at rest (Windows): the Peika window and the screen capture overlay are made when first opened, not at launch, and close again after a few minutes hidden. That is two fewer WebView2 processes and about 160 MB less while you are not using them. The first opening takes a moment longer.
- **The log** (Windows and Linux): Peika keeps its log file open instead of opening it for every line, and past about 1 MB it moves the old file to `peika.1.log` (replacing the one before) instead of deleting it, so the history just before a problem is kept. Same folder, same format, and it still never says what was heard or typed.
- **The Peika window** (Windows and Linux): the Settings window is now Peika's own window, with three little Peikas walking along a band at the top (they stop when the window is hidden, and stand still with reduced motion). Launching Peika again opens it, and it shows in the taskbar while it is open. Every setting is where it was; the dictation and Notetaker pages will join it.
- **Screen capture** (Windows), as on the Mac: `Ctrl+Alt+X` dims the screen, you drag out a part, and Peika swallows it. Its card can paste it into the window you were in, copy it, ask a new chat about it, or open it in Paint to draw on it. The image stays in Peika's temp folder only while the card has it, and nothing leaves the computer unless you ask the chat. Linux keeps the shortcut reserved.
- Under the hood, for dictation and the Notetaker: the bundled speech engine, the microphone and the sentence cutter move out of voice into a shared speech service (`src-tauri/src/speech/`), with one rule about listening. While something else claims the microphone, "OK Peika" stands aside and comes back after. Voice works as before; the models and their folder are unchanged.
- **The Crypto pill** (Windows and Linux), as on the Mac: the price of up to eight coins from Coinbase or OKX public market data (no account, no key). Each shows its 24-hour change and a sparkline of the last 24 hours. Prices refresh every minute and the curves every ten, only while the pill is on. Exchange, currency (USD or EUR) and coins are in Settings → Integrations (default BTC, ETH, SOL in dollars), and a row opens the pair on the exchange.
- **Attach the window in front to the chat** (Windows): `Ctrl+Alt+F`, or letting go of Peika on the desktop with `Ctrl` held over a window, starts a new chat about that window. It carries the app, the window's title and, for a browser, its http(s) address read from the address bar. The window shows on a chip you can take off before you send, and goes with the first message only. Linux keeps the shortcut reserved.
- **Several permission requests wait their turn** (Windows and Linux), as on the Mac: a second agent's request no longer goes back to its terminal while a card is up. Up to five wait, oldest first; the card says "1/3" and names the project that asks, and answering it brings up the next. Each still runs out on its own after 110 s, and one answered in the terminal, or whose turn ends, leaves the queue.
- The macOS and iPhone app, the relay, the scripts and the specs say Peika too: bundle ids are `dev.kura120.peika` (Mac direct build `dev.kura120.peika.direct`), the Apple team id and the original's hosted relay address are gone, and `Sources/CoucouKit` is `Sources/PeikaKit`. Not built or run: there is no Mac or Xcode here.
- The original app icons and menu bar icon are replaced by the cloud, and the Mochi character stills and outfit sheet are removed. The sounds and the other media stay until Peika has its own.
- The Android app is removed from the repository (its code is © Rhytam Biswas, the original's side project, not Peika's), along with its workflows, its docs and its Pages section. The phone link goes with it (see below).
- **Coucou is now Peika** (Windows and Linux) — a new name and a new character: a small cloud instead of the blob. Click it and it plays peekaboo (covers its eyes, shrinks and trembles, then jumps back); three quick clicks make it dizzy. Its hands are puffs, the wardrobe is refitted to it, and the app icon is the cloud. The wake phrase is « OK Peika ».
- Peika starts fresh: settings live in `%APPDATA%\Peika` (`~/.config/peika` on Linux), the hook is `peika-hook`, environment variables are `PEIKA_*`, and the Tauri identifier is `dev.kura120.peika`. Reinstall the agent hooks from Settings (and remove the old `coucou-hook` entries from `~/.claude/settings.json`), and enter your API keys again.
- The phone link is removed from the desktop app: the Rust module and its crates (rustls, mdns-sd, WebSocket, QR code), the Settings → Phone link page, the island's publishing, and their strings and tests. It only served the Android app.

- **Coucou for Android**, by @Rhytam23 — your agents, Allow and Deny with your fingerprint or screen lock (even on a locked phone), answers to Claude's questions, chat through the computer's own keys, plan usage and services, an optional island over other apps, a widget, a quick-settings tile and an ongoing notification. It pairs with Coucou 0.4.0 or later on Windows or Linux. Android 11 or later, English only; the first signed APK is on its way. Build it today from [`android/`](android/README.md) (#501 by @Rhytam23)

## Windows and Linux 0.4.0 — October 11, 2026

- **Your Android phone** — Settings → Android phone: the link for [Coucou for Android](android/README.md), an opt-in server on your local network, off by default (nothing listens until you turn it on), paired with a QR code and a pinned certificate. "Pair again" disconnects every phone, a command too long to show in full can only be allowed on the computer, and each extra (session details, answers, chat through your own keys, file changes, plan usage, services) has its own switch (#500 by @Rhytam23)
- **Plan usage**: Settings and the README say that the Claude gauge needs the Claude Code command-line tool, not the Claude desktop app (#479 by @Rhytam23)
- Newer versions of the GitHub actions in the build workflows (#499 by @Rhytam23)

## 0.3.0 — October 11, 2026

- **« OK Coucou »: talk to Mochi** *(macOS, GitHub build)* — say « OK Coucou » and ask anything, in English or French. Claude is Coucou's brain, with your own Anthropic API key: add or swap pills, play music, ask how much you made on Stripe today, your GitHub stars, your Vercel deploys, what your agents are doing, search the web, open an app. It keeps the thread, asks back when something is missing, and listens again for your answer. Speech recognition runs on your Mac; your words and the data Coucou reads to answer go to Anthropic, never audio. Turn it on in Settings → Voice
- **Emails by voice** — « send an email to Enzo to tell him the image is ready »: Coucou finds the address in your contacts, writes the email, opens it in the notch, and you drop an attachment on the notch if you want one. Nothing is sent until you click Send
- **Mochi lives the conversation** — he listens (his eyes follow your voice), thinks, talks back, and winks when he's done. The answer shows under the notch: click it to read it in full. You can open the island while he talks
- **His voice** — the Mac's voices with Woman / Man and pitch, the best installed voice picked automatically (Premium voices recommended), or ElevenLabs with your own key
- **Smoother and lighter** — animations at the display's full rate, a hidden island that really rests, and less background work everywhere (pollers, logs, Mochi on the desktop)

## Windows and Linux 0.3.0 — October 9, 2026

The first Linux release since 0.1.1, so on Linux it also brings everything in Windows and Linux 0.2.0 below.

- **Open on hover**: the island opens when the pointer reaches it and folds again shortly after it leaves; a click inside keeps it open — Settings → General, off by default
- **Your own sounds**: put a file named like one of Mochi's sounds (`finish.wav`, `approval.mp3`, `greet.m4a`…) in the sounds folder to replace it — Settings → General → Open sounds folder, Reload sounds
- **A colour of your own for each Mochi**: click a pill's colour dot in Settings (#320 by @shakibbinkabir)
- **Mochi to the desktop from the keyboard**: `Ctrl+Alt+D` sends him out and brings him home, like ⌃⌥D on the Mac
- **Keyboard in the open island**: `Ctrl+↑` / `Ctrl+↓` move through the GitHub lists and `Ctrl+O` opens the row; `Ctrl+E` opens the latest diff
- **Spotify pill** *(Linux)*: the track, play/pause and next on the pill; the cover, progress with seek, shuffle, repeat and volume on the card, read from Spotify over MPRIS — and Mochi dances to it, in the island and on the desktop
- **Global shortcuts on Wayland** *(Linux)*: registered with the desktop through the GlobalShortcuts portal (KDE Plasma 6, GNOME 48+, Hyprland, COSMIC…); where there is none, the commands to bind by hand stay in Settings → Shortcuts
- **Open terminal brings the terminal forward** *(Linux)*: on X11 and KDE Plasma (Wayland too), and the right tab in kitty; GNOME on Wayland still opens the folder in VS Code
- Antigravity runs its tools again: Coucou answers "ask", so Antigravity keeps its own prompt and nothing is allowed on its own (#317 by @kobaltgit)

## Windows and Linux 0.2.0 — October 8, 2026

The Windows and Linux app catches up with the Mac, from 0.1.1 to 0.2.1 — everything except Apple Music and the iPhone, which depend on macOS and iCloud.

- **Agents**: Codex, GitHub Copilot CLI and Muse Code sessions with Allow / Deny in the island; Gemini CLI, Antigravity, Cursor Agent, OpenCode, Amp and Hermes sessions on their own pills; Claude Code sessions from the Claude app on Windows. Install them all from Settings → Agents, which shows the diff and takes a dated backup before writing — one hardened writer for every agent's config (#278 by @Totopo27, #298 by @kobaltgit, #231 by @BeyondBirthday07)
- **Questions**: answer Claude Code's multiple-choice questions from the island; answers are checked against the questions asked, and a question answered in the terminal takes the card down (#216 by @PythonTilk)
- **The permission card** comes up for every agent, brings its pill forward, can be folded without answering, and never decides on its own
- **Chat**: Anthropic, Google AI, OpenAI and OpenRouter, switchable by clicking the model name; local models through Ollama, LM Studio or any OpenAI-compatible server, streamed, thinking hidden; Markdown answers with a copy button; full answers; your first name in the greeting; `COUCOU_ANTHROPIC_BASE_URL` for a gateway, https only (#161 by @4rchila, #166 by @AlphaIsYour, #173 by @AinzDerErste, #206 by @Totopo27)
- **Plan usage**: Claude's 5-hour and weekly limits and Codex's, in the island header (#171 by @AinzDerErste)
- **Live diff**: each file Claude edits shows in the ticker with its +N −M, and a click opens the diff; the finished card shows Claude's final message
- **GitHub**: your pull requests with their CI, reviews waiting for you, the CI of your default branches, alerts when CI turns red or green, and your contribution grid
- **Mochi**: the wardrobe and seasonal outfits, the new greeting and its sound, and Mochi on the desktop (Windows, X11 and layer-shell compositors)
- **Keyboard shortcuts** from anywhere, changeable in Settings → Shortcuts; the defaults never type an AltGr character on French, German, Spanish, Italian or Portuguese keyboards
- **Weekly recap** on Monday mornings, shareable as an image; history stays on your computer
- **Pills**: declare the tools you use and pick your main one; hook-based pills no longer ask for a key; "Open terminal" brings the session's own window forward on Windows
- **10 languages**: English, 中文, हिन्दी, Español, العربية, Français, বাংলা, Português (Brasil), Русский, Bahasa Indonesia — Settings → General → Language (#228; picker from #226 by @alexisrja)
- **File drop** works from every Explorer view, and Cancel works (#240 by @KauaDc, #126); only files a real drop delivered can be read
- **Linux**: auto-close on KDE/Wayland and GNOME (#160 by @4rchila, #136), the island at the top on GNOME (#149 by @betodoescher), pinned to its display on Hyprland and Sway with a display picker (#227 by @chuxclay), GNOME large text no longer cuts the island (#122), an Arch Linux PKGBUILD (#299 by @FabioLukas123, #230)
- The step ticker no longer stops at a session's 20th step (#265 by @PythonTilk), ticker steps keep their own line (from #203 by @shakibbinkabir), `tauri dev` no longer crashes on EBUSY (#202 by @Andrev-91)

## 0.2.3 — October 8, 2026

- **Terminal sessions**: Claude Code sessions started in Warp, Terminal, iTerm, Ghostty, cmux or Orca show in the notch, and "Open terminal" brings back the app the session runs in. Answering their questions and permissions from the notch is opt-in — Settings → Agents (#282 by @guerraOrzc, #238 by @mateuslamaral)
- **Spotify pill**: what's playing in Spotify, with play/pause and skip (#246 by @JhoanG956)
- **A colour of your own for each Mochi**: click a pill's colour dot in Settings → Active pills (#320 by @shakibbinkabir)
- **Dictate in the chat** *(GitHub build)*: click the mic and talk in any of your languages — Coucou listens in your Mac's languages and keyboard layouts and keeps the one you spoke; right-click the mic to pick a language. On-device when the Mac supports it (#116 by @xynlaze234)
- **Open on hover**: the island opens when the pointer reaches the notch and closes when it leaves — Settings → General → Behavior, off by default (asked by felix11zx)
- **Your own sounds**: drop a file named after one of Mochi's sounds in the sounds folder to replace it — Settings → General → Sound (#116)
- Antigravity runs its tools again: Coucou answers "ask", so Antigravity keeps its own prompt and nothing is allowed on its own (#317 by @kobaltgit)

## 0.2.2 — October 8, 2026

- **Choose Mochi's screen**: the screen with the notch, the main screen, a specific display, or "Follow the mouse" — Settings → General → Display. The island moves right away and finds its place again when screens are plugged in or out; Mochi's gaze is right on any display arrangement (#236 by @steeven-th)
- **Claude Desktop pill**: Claude Code sessions started from the Claude app's Code tab get their own pill instead of being ignored; their permission prompts stay in the Claude app (#191 by @samuelmtz2000)
- **Codex plan usage**: a Codex pill next to the Claude one shows your Codex limits and free resets, read from the Codex CLI — Settings → Agents → Plan usage *(GitHub build)* (#244 by @Ace3Z)
- **Questions** show in full, with each option's description (#249 by @Mehdi-fsn)
- A pending permission can be folded away with Escape in the notch or the toggle shortcut, without answering it; Escape typed in another app never hides it (#290 by @jhannesreimann)
- Pills that run on hooks (Claude Code, Cursor, Codex, Gemini CLI, Antigravity, Copilot CLI, Muse Code, OpenCode, Amp, Hermes) say whether their hooks are installed instead of asking for a key (#183 by @TheodoreRiant)
- The chat keeps Claude's whole answer — web-search answers were cut after the first block (#67 by @RAMZI0TO99)
- `~/.claude/settings.json` is never rewritten from scratch when it can't be read, the backup must succeed before anything is written, and nothing is written if the file changed since the preview (#243 by @Fabian-2026)
- The auto-close delay set in Settings is respected (#25 by @Kamasoutra); reopening Coucou brings the island back (#270 by @AndersonPGS)
- Fixed a crash an hour after a file edit (#286 by @i87ce)
- Lighter when hidden: the island checks the pointer 8 times a second instead of 60 while it is hidden and the pointer is away from it

## 0.2.1 — October 7, 2026

- **Hermes Agent** (Nous Research, open-source): sessions appear in the notch — live tool steps, the final response when done, and the platform (Telegram, Discord…) when running via the gateway. Install from Settings → Agents → Hermes: it writes a small Python plugin to `~/.hermes/plugins/coucou/` and enables it in `~/.hermes/config.yaml`, with the same preview, backup and confirmation flow as other agents *(macOS, GitHub build)* (#288)
- Hermes approval requests show a "⏳ Approval pending in Hermes" step in the notch. Approving directly from the notch isn't supported yet — current Hermes versions (0.15.x) don't expose the transport API. The Approvals toggle in Settings will activate automatically once Hermes adds it (#288)
- Coucou never blocks Hermes: if the app is closed or unreachable, Hermes continues normally and handles approvals itself (#288)

## 0.2.0 — October 6, 2026

- GitHub Copilot CLI and Muse Code sessions show up in the notch: see every step live and approve or deny permissions right from the island. Install from Settings → Agents → Copilot CLI / Muse Code, which shows what will change in your config and backs it up before writing *(GitHub build)* (#263)
- OpenCode sessions appear in the notch via a small JavaScript plugin: install it from Settings → Agents → OpenCode. Same installer flow — preview, backup, confirm. OpenCode never blocks on the plugin (fire-and-forget), so Coucou never slows it down *(macOS, GitHub build)* (#263)
- Amp sessions appear in the notch the same way, via a TypeScript plugin: Settings → Agents → Amp *(macOS, GitHub build)* (#263)
- Weekly recap: on Monday morning, the first time an agent starts working or your Mac wakes, Coucou shows a card for the past week — time spent, sessions, files and lines changed, commands run, permissions and questions, plus your top agent, top project, busiest day and longest session. Open it any time from the menu bar with "Weekly recap" (#264)
- Share your week as a 1080 × 1920 image with Mochi: copy it, save it or share it from the notch. A privacy toggle lets you hide project names before sharing (#264)
- Everything stays on your Mac: the recap reads from a local history file (12-week rolling window) that never leaves your machine. Clear it any time in Settings → General → Weekly recap (#264)
- Coucou now speaks English, 中文, हिन्दी, Español, العربية, Français, বাংলা, Português, Русский and Bahasa Indonesia. Pick your language in Settings → General → Language, independent of your system locale. Translations welcome — open a pull request (#268)

## 0.1.9 — October 6, 2026

- Services up close on the iPhone: tap a service and your Mac fetches live data from its API — Vercel, GitHub, Stripe, Resend, Cal.com, n8n and Notion. The keys never leave the Mac; the detail is written to your iCloud encrypted (#251)
- Act from the iPhone: Vercel (redeploy, promote to production, cancel a build), GitHub (re-run failed jobs, approve, squash and merge), n8n (activate, deactivate, retry a failed run). Each action runs only if it was offered on an item in the last detail the Mac published for that service, is used once, and must be less than 5 minutes old. Nothing that moves money or sends an email (#251)
- The Live Activity starts 20 seconds after the Mac locks, not immediately, so a quick lock and unlock doesn't spend one of iOS's hourly starts. It starts right away when an agent is waiting for a permission or has a question (#251)
- After unlocking, the Live Activity waits 30 seconds before ending, in case the Mac locks again — useful on a laptop that goes to sleep the moment you put it down (#251)
- If the iPhone has no update token yet (iOS held back the start), and an approval or question is waiting, the Mac starts the activity again once for that specific request (#251)
- Cal.com upcoming bookings work again: the API v2 expects `afterStart` / `beforeEnd`, not `start` / `end`, so the bookings page was empty (#251)

## 0.1.8 — October 5, 2026

- Coucou on iPhone: turn on Settings → General → iPhone (off by default) and your agent sessions show up live in the Coucou iPhone app and its widgets, through your own private iCloud. Project names, commands and questions are encrypted with your iCloud keys; turning it off deletes them (#209, #211, #212, #213)
- Allow or deny a permission from the iPhone: a notification with the command, Deny right from it, Allow behind Face ID. Your Mac only applies a decision meant for the exact request it is waiting on, and the request expires after 2 minutes. The iPhone keeps a history of your decisions (#220)
- Lock your Mac while an agent works and Mochi moves to your iPhone's Lock Screen and Dynamic Island, then comes back to the notch when you unlock. Turn it on under Settings → General → iPhone. It goes through a small relay that only sees the agent's name and state (#221)
- Mochi, the pills and the diff engine now live in a shared package used by both apps; nothing changes in the notch (#210)
- The iPhone sees more of what your Mac sees: every service Mochi (GitHub, Stripe, Vercel, Resend, Cal.com, n8n, Notion) with its latest items, and the last turn of each session with its commands and diffs, all encrypted with your iCloud keys. No API key ever leaves the Mac (#224)
- Send the next instruction to Claude Code from the iPhone (GitHub build, off by default): your Mac picks it up within 15 seconds and continues the session in its own folder (#224)
- Answer Claude's questions from the iPhone: your Mac applies an answer only if it matches the question still waiting (#241)
- The Live Activity counts the time since Mochi left, and shows Allow and Deny while a command waits for you (#232, #241)
- A new coucou sound for Mochi's greeting (#241)

## 0.1.7 — October 4, 2026

- Keyboard shortcuts from anywhere: ⌃⌥Space opens the chat, ⌃⌥A jumps to a waiting permission or question, ⌃⌥T brings your terminal forward, ⌃⌥] and ⌃⌥[ switch pills, ⌃⌥M mutes Mochi, ⌃⌥D sends him to the desktop and back, ⌃⌥G opens the wardrobe, and ⌃⌥W attaches the front window to the chat (GitHub build) (#205)
- In the open island: ⌘← ⌘→ and ⌘1–9 switch pills, ⌘↑ ⌘↓ and ⌘O move through a card's list, ⌘E opens the diff, ⌘↩ sends, ⌘K starts a new chat, ⌘P pins the island (#205)
- Every global shortcut can be changed or turned off in Settings → Shortcuts, which also flags combinations another app already uses. They need no Accessibility permission (#205)
- ⌘⇧N now opens and closes the island (#205)

## 0.1.6 — October 4, 2026

- Mochi on the desktop: drag him out of the notch and drop him anywhere on your desktop. He hangs out there, follows your cursor with his eyes, wears his outfit and dances to your music (#198)
- When Claude needs you, he flies back to the notch with the permission or the question, then returns to his spot once you answer. He does a happy jump when a task finishes (#198)
- Click him to poke him, right-click for the wardrobe, drop him on a window to attach it to the chat (GitHub build), and drop him on the notch or double-click him to bring him home (#198)
- He falls asleep when nothing is going on, and remembers his spot between launches (#198)

## 0.1.5 — October 4, 2026

- Dress Mochi up: right-click him to open the wardrobe and pick a party hat, beanie, crown, witch hat, Santa hat, bunny ears, bow, sunglasses, round glasses, scarf or pumpkin, all drawn in code (#195)
- Auto mode dresses Mochi for the seasons on his own (#195)
- Outfits follow his head in 3D, glasses stay on his eyes, soft parts react when you tap or move him, and outfits come and go with a transition. Only the main Mochi wears them (#195)
- A new launch greeting: Mochi drops into the island, bounces, slides to the side and waves hello with a quick little hand, then comes back, with a new soft whisper of a sound (#196)
- Mochi's body is no longer clipped at two corners during the greeting (#196)

## 0.1.4 — October 3, 2026

- See what Claude is editing, live: each file edit shows up in the session ticker with its +N −M lines, and a click opens the diff right in the notch (#177)
- When Claude finishes, the session card shows its final message instead of the last step, without the shimmer (#177, #179)
- GitHub pill: your open pull requests with their CI status, the pull requests waiting for your review, and the CI of the default branch of your recent repos. Click a row for the list, then an item to open it on github.com (#181)
- GitHub alerts: a badge and a sound when the CI of one of your pull requests turns red or green, when a default branch breaks, or when someone requests your review. Fast CI runs are caught too, and the card refreshes when you open it (#181, #185)
- Your GitHub contribution grid: the last 7 days in the GitHub card header, click it for the past 23 weeks, and click a day for its count (#187)
- The GitHub token needs read access to pull requests and CI: a classic token with the repo scope, or a fine-grained token with read access to Pull requests, Commit statuses and Actions (#181)
- The finished view no longer overflows the card (#179)

## 0.1.3 — October 3, 2026

- Answer Claude's questions from the notch: when Claude Code asks a multiple-choice question, pick an option or type your own answer right in the island, and Reply in terminal hands it back. Update your hooks in Settings to turn it on (#165) — thanks @Vega8991 for the idea (#94)
- Claude plan usage (GitHub build): turn on Settings → Agents → Plan usage to see your 5-hour and weekly limits in a small pill in the notch header, and click it for the details and reset times. Pro and Max plans; your current status line keeps working (#159)
- Chat with local models through Ollama or LM Studio, no API key needed: connect them in Settings → Chat → Local models. Answers stream in, and thinking blocks stay hidden (#156)
- Markdown in chat answers: bold, lists, headings, quotes, and code blocks with a copy button. Links open only when they are web links (#156)
- Apple Music (GitHub build): see what is playing in the notch, play, pause and skip on hover, and Mochi dances along (#144, #153)
- Settings are now organized in a sidebar (#153)
- The chat greets you by your own first name (#154)

## 0.1.2 — October 2, 2026

- Codex support (GitHub build): sessions show up live on the Codex pill, and permission requests get Allow and Deny in the notch. Install from Settings → Codex Hooks, then trust the hooks once with /hooks in Codex (#130) — thanks @lacatu5
- Cursor: Claude Code started in Cursor's terminal shows up on the Cursor pill, and you can answer its permission requests from the notch (#120).
- Pick your main coding tool in Settings → Active pills: VS Code, Cursor, Codex or Antigravity (Codex and Antigravity: GitHub build). It stays on and no longer takes one of the 4 slots (#120).
- The permission card stays in the notch until you answer it: the mouse no longer folds it, and reopening the island shows the request again (#117).
- The permission card also shows when the island is already open, and the pill you were on comes back once you answer (#120).

## 0.1.1 — October 2, 2026

- Declare the tools you use in Settings: Gemini CLI, Antigravity, Anthropic, Google AI and OpenAI pills join the existing ones (Cursor and Codex pills are coming soon), and you pick the main pill.
- Chat now supports Google AI (Gemini) and OpenAI in addition to Anthropic; switch provider and model by clicking the model name in the chat view, on macOS.
- Linux version: the Tauri app now builds for Linux too (AppImage, .deb, .rpm), with the island as a layer-shell overlay on Wayland and Claude Code hooks over a private Unix socket (#21) — thanks @Davy133
- Compact island on screens without a notch (#22) — thanks @Kamasoutra
- Only web links (http/https) open from the notch; other kinds of links from Claude or integrations are ignored (#16) — thanks @Cris1670
- Hook socket limited to your own user account, with size and time limits; logs no longer keep commands, n8n data or full URLs, and stay under 1 MB (#16) — thanks @Cris1670 and @Vignesh-Thangamariappan
- The island always reopens after folding, and Settings opens below it, resizable — thanks @rouderz
- Choose the Claude model for the chat in Settings; the list comes from your Anthropic account, and Claude Sonnet 4.6 stays the default — thanks @rouderz
- Windows build artifacts are now downloadable from a manual CI run — thanks @MysJofR
- Any agent can talk to Mochi: tag a hook payload with `coucou_agent` (e.g. `nb-hook --agent my-agent`) and it gets its own pill in the island (#7, #9) — thanks @lacatu5
- Gemini CLI and Antigravity (agy) hook support on macOS: install from Settings and their sessions show up in the island — thanks @corefusiion

## 0.1.0 — September 27, 2026

- First release: Mochi lives in your notch, breathing, blinking, with eyes that follow your cursor
- Claude Code sessions: live steps, approve permissions, answer questions, jump to the terminal
- Chat with Claude from the notch
- Drop a file on the notch to ask a question about it or send it by email
- Drag Mochi onto any window to attach it as context
- Integrations: Stripe, n8n, GitHub, Vercel, Resend, Notion, Cal.com
- 28 handcrafted sounds
- Hides when idle, peeks out when you hover
