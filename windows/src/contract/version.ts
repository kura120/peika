// The version of what a theme is told and may ask. Within a version only
// additions are made, never a removed or renamed field or ability name: a
// theme written for this version keeps working as long as Peika serves it.

export const CONTRACT_VERSION = 1 as const;

// The shelf adds, inside version 1, the asks `shelf-open` and `shelf-undo-remove`
// and the optional `ShelfState.undo`; a theme that does not know them ignores them.
// Then the capture card: the optional `ShelfState.taken` and the asks
// `capture-paste`, `capture-copy`, `capture-ask`, `capture-draw` and `capture-close`.
// Then the optional `MusicState.cover`, the track's picture.

// The first additions of the new island (the lights, jobs, questions, the
// room a request takes, who is here, what happened and the shelf) are made
// inside version 1: they are new Snapshot fields, new asks and new helpers,
// and nothing was removed or renamed. A theme built for the first set ignores
// what it does not know; one that needs an area reads that area's `feed`.
//
// The second set is made inside version 1 the same way: nine more areas
// (music, timers, usage, today, conversations, the ask line, voice, quick
// controls, the bar's choices), a read-only `find`, a separate stream for the
// voice's loudness, and the asks for them, including the press areas and the
// dot place of each size.

// The third addition is also inside version 1: `QuickState.motion` (follow, full,
// reduced, unknown) and the free ask `set-motion`. `unknown` behaves as `follow`.

// The fourth addition is inside version 1 too: a `cursor` stream beside the
// voice's level (where the pointer is near the theme's window, or none), the
// `prefs` area (auto-shrink, the status chip, and until when Peika is hidden),
// and the asks `set-pref` and `hide-for`.

// Settings adds optional fields to `prefs` (the size, which cards show, quiet
// hours, the sounds and the hotkeys), more `set-pref` changes and the ask
// `set-hotkey`. A host that cannot keep them leaves the fields out and refuses
// the asks with a reason.
