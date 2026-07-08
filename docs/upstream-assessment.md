# Step 1 assessment — Daily Notes Editor as upstream base

*Assessed 2026-07-08 against commit `feat: support refresh button` (2025-04-05, HEAD of master).*

## Verdict

**Upstream is de facto abandoned. Recommend Step 2 (standalone plugin), reusing its proven techniques.**

## Maintainer responsiveness

- Last commit / release: **2025-04-05** — 15 months ago.
- Open issues pile up untriaged (gap-related feature requests, iOS bugs from 2026 with no maintainer reply).
- Community PRs from Nov 2025 – Feb 2026 sit open unmerged: [#75](https://github.com/Quorafind/Obsidian-Daily-Notes-Editor/pull/75), [#76](https://github.com/Quorafind/Obsidian-Daily-Notes-Editor/pull/76), [#77](https://github.com/Quorafind/Obsidian-Daily-Notes-Editor/pull/77), [#81](https://github.com/Quorafind/Obsidian-Daily-Notes-Editor/pull/81), [#83](https://github.com/Quorafind/Obsidian-Daily-Notes-Editor/pull/83).
- Worse than silence: PRs [#79](https://github.com/Quorafind/Obsidian-Daily-Notes-Editor/pull/79) and [#82](https://github.com/Quorafind/Obsidian-Daily-Notes-Editor/pull/82) were **closed without merging** (2026-02 and 2026-06) with no replacement commits.
- The maintainer is *not* inactive on GitHub — daily activity through July 2026, all on unrelated projects (Rebon et al.). This plugin has been deprioritized, not orphaned by absence, which makes a revival even less likely.
- Fork landscape: ~10 forks, none with new commits; the most recently pushed (June 2026) is just a sync. No community fork to rally behind.
- **No LICENSE file** and no `license` field in package.json/manifest.json — legally "all rights reserved," so the codebase cannot simply be forked/copied wholesale. (Its `leafView.ts` is itself derived from Hover Editor's `popover.ts`, which *is* MIT — derive from that source instead and credit it.)

Conclusion: a gap-day PR would very likely join the pile of unmerged community PRs. Opening a courtesy issue is still cheap and leaves a paper trail of "we tried upstream first" — draft below — but don't block on it.

## Architecture notes (what to learn from)

Source is small: ~4.7k lines total, Svelte 3 + TypeScript.

- **`src/dailyNoteView.ts`** — `ItemView` subclass (`DAILY_NOTE_VIEW_TYPE`); toolbar menus for range/mode/sort; mounts the Svelte root in `setState` (so view state restores across restarts); hourly interval calls `check()` for midnight rollover; `vault.on("create"/"delete")` handlers forward to the component.
- **`component/DailyNoteEditorView.svelte`** — the timeline. Holds `filteredFiles` (from FileManager) and `renderedFiles` (incrementally appended). Infinite scroll: a sentinel div observed by `svelte-inview`; while visible, a **`setInterval(handler, 1)`** appends one file per tick (crude; replace with batched appends). Each note wrapper is observed with `rootMargin: "80%"` and toggles a `shouldRender` flag — this is the virtualization signal.
- **`component/DailyNote.svelte`** — per-note editor lifecycle. When `shouldRender` flips true → `spawnLeafView()` + `setViewState({type: "markdown", state: {file, mode: "source"}})`; when false → unload after a 1s debounce, `leaf.detach()`. Scroll-jump mitigation: after 400 ms it reads the CM6 DOM height and pins it as `min-height` on the container, which persists after unload. Height is measured **once** — stale if content grows — a known jank source and the thing to do properly in a standalone.
- **`leafView.ts`** — the semi-private API module (adapted from Hover Editor's `popover.ts`, per its header comment which also explicitly invites reuse). Trick: `nosuper(HoverPopover)` creates a HoverPopover subclass without running its constructor; it owns a detached `WorkspaceSplit` and grafts real `WorkspaceLeaf` instances into an arbitrary container element. Also requires `dailyNoteViewIndex.ts`'s monkey-patches around workspace leaf handling. This is exactly the module to encapsulate (and the main API-breakage risk).
- **`utils/fileManager.ts`** — enumeration. Daily mode wraps `obsidian-daily-notes-interface`: `getAllDailyNotes()` → sort keys descending → `TFile[]`. Range filtering by parsing `file.basename` with the user's daily-note format. `createDailyNote(moment())` used for the existing "create today" affordance — template/folder-respecting, exactly what gap-days need, and the `fileCreate` vault-event path already splices newly created notes into the rendered list in order.

**Key gap for our spec:** the data model is *files only* — `renderedFiles: TFile[]`. Skipped days simply don't exist in the pipeline; there is no date-sequence walk anywhere. A gap-day feature means changing the timeline item type to `(TFile | MissingDay)[]`, generating the date sequence between note dates (daily mode + date-sorted only), rendering a slim placeholder row, and on click `createDailyNote(date)` — the existing create/insert machinery then swaps in a live editor. Estimated ~200–300 lines in this codebase. Feasible — the blocker is governance, not code.

Other observations: leftover `console.log` spam in hot paths; range changes reset scroll to top; `min-height` pinning never updates; mobile issues widely reported (#74, #78, #84, #87). The virtualization exists but is exactly the "gets janky at scale" tier the project brief predicted.

## What to carry into Step 2 (standalone)

1. **Editor embedding**: re-derive the detached-leaf technique from Hover Editor's MIT `popover.ts` (credit it), not by copying the unlicensed `leafView.ts`. Same mechanism, clean provenance. Keep it in one isolated module.
2. **Enumeration/creation**: `obsidian-daily-notes-interface` (`getAllDailyNotes`, `getDailyNote`, `createDailyNote`, `getDailyNoteSettings`) — proven here, zero own config.
3. **Virtualization, done right**: IntersectionObserver signal is fine, but replace one-shot height pinning with `ResizeObserver`-tracked heights + scrollTop compensation when off-viewport items change height; batched loading instead of the 1 ms interval; timeline model of dates (with gaps) rather than files.
4. **View-state restore** via `getState`/`setState` and the midnight-rollover `check()` pattern — both worth keeping.

## Draft upstream issue (courtesy; post before/alongside standalone work)

> **Title: Feature proposal: render skipped days as one-line "create" placeholders**
>
> In daily mode, days with no note are silently absent from the timeline. For journal-style use, a skipped day is information — and a natural creation affordance.
>
> Proposal: in daily mode with date sorting, walk the date sequence between existing notes; where `getDailyNote(date, allNotes)` is null, render a slim placeholder row (e.g. `Wed, Mar 12 — create`). On click, `createDailyNote(date)` (template/folder-respecting, as the existing "Create a daily note for today" path) and swap in a live editor — the existing `fileCreate` insertion logic already handles ordering.
>
> Concretely: change `renderedFiles: TFile[]` to a `(TFile | MissingDay)[]` timeline in `DailyNoteEditorView.svelte`, with sequence generation in `FileManager`. Bounded by the filtered range ("all" would bound at oldest-note → today). Off by default behind a toggle if you prefer.
>
> I'm happy to implement this as a PR if you're open to it. Is this a direction you'd accept?
