# Web UI capability ledger

Status: living document, updated when a capability lands or changes. Scope is the web
shell (`src/shell/web`) only; the desktop shell is `src/shell/qt_legacy`.

Companion documents: `docs/architecture/web-ui-parity.md` for desktop deltas,
`docs/architecture/web-api.md` for the HTTP/SSE contract, and the repository `BUILD.md`
for build and test commands.

## Rules

These are invariants, not implementation notes. A change that breaks one of them is a
regression even if the UI still looks right.

- **R1 — Selection highlight applies on release.** A drag selection, and a double-clicked
  word, highlight matches only after the mouse button is released. Row drags never leave a
  word highlight behind.
- **R2 — The selection outranks a colour label.** A highlighted word paints its own
  background over the label colour, and a right press keeps the marker because the context
  menu acts on that selection. A left press elsewhere clears it.
- **R3 — Chip terms follow the regex toggle.** With the regex toggle on, each chip is
  interpreted as a regular expression; off, each chip is a literal. Boolean quoting is
  syntax, not part of the term, so it is never escaped. Boolean AND/NOT composition is
  preserved in both modes (the desktop flattens chips to alternation in regex mode; this is
  a deliberate divergence).
- **R4 — One shared cursor.** The pane owns `currentLine` (the desktop
  `CrawlerWidget::currentLineNumber_`). Views keep only what they paint: the filtered view's
  `selectedLine` is its own selection. Projection reloads reopen at the shared cursor passed
  as `repositionLine`; the filtered view has no anchor of its own.
- **R5 — Marks move both views.** Mark navigation is global: the main view jumps and the
  filtered view reveals the same source line, landing on the projection row at-or-before it.
- **R6 — A replaced search keeps the position.** Changing the pattern reloads the projection
  and reopens at the shared cursor instead of the first row; follow mode opts out and stays
  pinned to the newest page.
- **R7 — The tail is always reachable.** The filtered range carries one extra row below the
  last result (desktop parity), and the last row must render fully inside the scroll
  viewport even with a horizontal scrollbar or wrapped rows.
- **R8 — Settings wording is neutral.** The highlight settings are "selection highlight
  background/text" because they cover drag selections and word selections alike.
- **R9 — Commands and bindings persist separately.** Recorder commands live in
  `config.toml`; per-file bindings live in `session.toml`. Server-side execution is enabled
  by default only for loopback deployments.
- **R10 — File changes refresh silently.** A `file.changed` event triggers a reload; a
  `file.stat` poll is the fallback. There is no "file changed, click refresh" prompt for a
  single file. Composite snapshots are the deliberate exception: they keep their opened
  geometry, show that a source changed, and wait for an explicit reload.
- **R11 — One highlight implementation.** The main viewport and the filtered view both
  paint the chunks the engine composes (`render.viewport` / `render.filteredLines`). The
  search view overlays only what it owns (the word hit, the row selection); it never runs
  the highlight rules, the search pattern or the colour labels itself. Because the engine
  composes every row a request returns (~40 µs a row), a filtered window is sized to the
  painted rows plus a scroll margin (48 rows, 96 when wrapping), not to a large prefetch.
- **R12 — The server issues the client identity.** The page adopts `clientId` from
  `session.connect`, from every `X-Klogg-Client-Id` response header and from
  `client.hello`; a replaced id (or a new `serverBootId`, which identifies the server
  process even when the ids repeat) means the old resources are gone, and the page
  recovers by reloading. The reload keeps the active file in the URL, so whenever the
  saved session holds that file the window is restored from the session — tabs, search
  and scroll position — instead of reopening a bare file. Only the visible tab polls or
  fetches frames: a hidden pane keeps its state through the event stream.

## Implemented

Layout and navigation: desktop-style layout (file tabs, toolbar with reload/follow/top/stop
indexing and file info/encoding, main view, overview, search row, filtered tabs, draggable
splitter); multi-file tabs with per-tab scroll/search/marks/labels/wrap; tab context menu
(pin, close variants, open in new window, copy path, open directory, rename/reset); pinned
tabs on the left; session restore of tabs, scroll, current line, search and range, wrap,
labels; i18n for the whole UI in English and Chinese.

Files: open from the server directory browser (`fs.list`), URL or path, clipboard, recent
files, favourites, and the recorder; the open-log dialog groups sources as all/latest/
favourites/directories/URL/clipboard/record.

Composite documents: native multi-select and Ctrl-click selection in the directory browser
open a merge/order dialog. The inferred reading order is explained and editable (drag or
arrow buttons; date/time, rotation suffixes, numbered parts, then low-confidence mtime);
low-confidence selections default to separate tabs. A composite tab has a stacked icon and
segment-count badge; its context menu can expand it back into one tab per segment in order.
The toolbar keeps the normal file-chip path (plus a compact `2/4` position) and follows the
current line's source file, with size, modified time and encoding following that segment;
clicking the chip opens the ordered segment list, whose rows jump to that file's first line
and close the list. The main view draws a light rule with a borderless filename caption in
the gutter slot at each segment's first line, so labels never cover log text or add rows;
results show a `file:local-line` origin tag beside the global line number. Saved tabs and
new-window handoffs carry segment fingerprints; changed, missing or unverifiable sources
open the latest content with an explicit notice and do not replay the old view, marks or
search. Tabs restore their confirmed segment order. Backend: `file.openComposite`,
`file.reloadComposite`, `file.compositeStale` over the shared search/view APIs. Reload
runs atomically in the core and reuses unchanged indexed segments. A snapshot is not watched
or auto-followed; changed sources show an explicit reload action, and live search is disabled
with an explanatory tooltip. No forced encoding or recorder binding is offered, and
marks/selections remain on global line numbers. Selections are deduplicated and capped at
64 before metadata requests or the dialog.

Views: xterm viewport with an external gutter (line numbers, marks, matches, events); current
line highlight; mark rendering; row click, range drag, Shift extend, double-click word, and
in-row portion selection; Ctrl/Command-click toggles non-contiguous rows in both views, Shift
extends from the toggle anchor, and copying acts on the selected rows in display order;
wrap in both views with CJK cell widths; horizontal column window when unwrapped; overview
density strip with click/drag seek.

Search: case, regex and inverse flags; progress and previous/next match; compact context
popover (off/before/after/around, 1–1000 rows, changed in place without a rescan, never
counted as matches); search-term blocks (chip mode) as a global setting in Settings → Search
with OR/AND/NOT/NotAnd blocks and right-click add/exclude; start/end line range set from the
context menu; search history as a floating panel with fuzzy filter, per-entry delete and a
fixed clear button; auto-run toggle after add/replace.

Filtered view: matches or marks visibility; click a row to jump the main view; context menu
with copy, copy with line numbers, copy with colours, select all, mark, save, replace/add/
exclude search, highlight text, colour labels, and set search bounds; portion-aware actions;
virtualised window with a capped scrollbar. Rows are composed by the engine
(`render.filteredLines`) and carry the same chunks and gutter flags as the main view.

Colour labels: two-level menu with none, ten desktop palette colours, and clear all; the menu
flips to stay inside the popover.

Marks: gutter toggle, global previous/next shortcuts, state restored with the session and
replayed by the server after a restart.

Follow and events: follow reloads on change and pins to the bottom, with stat polling as the
watcher fallback (2 s default, configurable); SSE drives indexing, search, mark and engine
error events; encoding switch and stop-indexing button.

Settings: general (session, language, theme), view (font family/size/bold, wrap, zoom and
Alt-wheel scroll, line numbers, selection highlight colours), search (default regex/case,
auto-run, history size), files (default follow/encoding/poll interval/recent count), recorder
commands, shortcuts (two slots per action, desktop defaults), highlight rules, the ten-colour
palette, and an about page with client/server/API/capability details.

Desktop shortcuts that intentionally differ: there is no separate QuickFind, so `Ctrl+F` and
`Ctrl+S` focus the main search; opening a URL uses `Ctrl+Shift+L` so `Ctrl+L` stays free for
go-to-line.

## Not implemented

- Multiple named highlight sets and their merging.
- QuickFind and automatic search refresh.
- Event visualisation (extraction, slicing, export); the marks/matches visibility option for
  events is a placeholder.
- Predefined filters.
- URL opening over HTTPS (the server has no TLS client).
- Automated coverage for the context-menu "save to file" and "save selection to file" actions;
  both need a file dialog and have no e2e case.
