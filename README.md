# Continuous Journal

Logseq-style journal for [Obsidian](https://obsidian.md): one continuously
scrollable timeline of your daily notes, newest first. Days you skipped appear
as one-line placeholders — click one and the note is created in place (using
your Daily Notes folder, format, and template) with a live editor ready to
type into.

## Why not Daily Notes Editor?

[Daily Notes Editor](https://github.com/Quorafind/Obsidian-Daily-Notes-Editor)
pioneered inline multi-note editing, but it skips missing days entirely and
has been unmaintained since April 2025 (community PRs sit unmerged; see
[docs/upstream-assessment.md](docs/upstream-assessment.md)). This plugin is a
focused rebuild around the timeline-with-gaps model.

## How it works

- **Zero config.** Enumeration and creation go through
  [`obsidian-daily-notes-interface`](https://github.com/liamcain/obsidian-daily-notes-interface),
  so the core Daily Notes (or Periodic Notes) settings are the single source
  of truth for folder, date format, and template.
- **Real editors, windowed.** Each visible note is a genuine workspace editor
  leaf grafted into the timeline (the detached-`WorkspaceSplit` technique from
  [Hover Editor](https://github.com/nothingislost/obsidian-hover-editor), MIT).
  Notes far from the viewport are unloaded; their space is pinned to the last
  measured height (tracked live via `ResizeObserver`) so scrolling stays
  stable. Day sections are appended in batches as you scroll — a five-year
  vault does not mount two thousand editors.
- **Pure timeline core.** Date-sequence and gap logic live in
  [`src/timeline.ts`](src/timeline.ts) as pure string-date functions with a
  [test suite](tests/timeline.test.ts). Everything touching non-public
  Obsidian API is isolated in [`src/embed.ts`](src/embed.ts).

## Development

```bash
npm install
npm test          # timeline unit tests (vitest)
npm run dev       # watch build → main.js
npm run build     # typecheck + production build
```

To try it in a vault, link or copy `manifest.json`, `main.js`, and
`styles.css` into `<vault>/.obsidian/plugins/continuous-journal/` and enable
the plugin. For perf testing, generate a synthetic history:

```bash
node scripts/gen-test-vault.mjs <vault>/journal 5 0.7
```

## Scope

`main` is deliberately a lean core: the timeline, windowed editors, gap-day
creation, and three gap styles (ghost titles / subtle rows / outlined
placeholders). Scrolling relies on the browser's native scroll anchoring
plus simple measured-height pinning.

Experimental features live on `feature/experiments`, to be re-extracted and
stabilized one at a time on their own branches:

- Sticky day titles while scrolling long notes.
- Trim long notes to a max height with inline unfold.
- File-explorer sync (highlight follows scrolling; two-way: opening a daily
  note scrolls the timeline instead of opening a tab).
- Condensed display of long runs of skipped days (first + "…" + last).

## Roadmap

- Time-Machine-style scrubber on the right edge: month/year ticks, a dot per
  existing note, drag to jump across months (kept strictly decoupled from the
  timeline core).
- Reading-mode sections / mobile polish.
