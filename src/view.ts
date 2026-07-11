import {
    ItemView,
    MarkdownView,
    Notice,
    TFile,
    WorkspaceLeaf,
    setIcon,
} from "obsidian";
import {
    allNotesByDate,
    createNoteForDate,
    dateOfFile,
    formatDate,
    hasDailyNotesConfigured,
    todayISO,
} from "./daily-notes";
import { EMBED_CLASS, EmbeddedEditor } from "./embed";
import type ContinuousJournalPlugin from "./main";
import {
    RenderItem,
    TimelineItem,
    buildTimeline,
    collapseGapRuns,
    timelineIndexOf,
} from "./timeline";

export const VIEW_TYPE = "continuous-journal";

/** Render units appended per batch while scrolling down. */
const CHUNK_UNITS = 90;
/** Editors go live this far (viewport multiples) around the visible area. */
const HYDRATE_MARGIN = "100% 0px";
/** How far below the viewport (px) the list is extended ahead of scrolling. */
const EXTEND_MARGIN_PX = 1500;
/** Off-screen editors are kept alive briefly to survive scroll jitter. */
const DEHYDRATE_DELAY_MS = 1500;
/** Height assumed for a note that has never been measured. */
const FALLBACK_NOTE_HEIGHT = 120;

interface DaySection {
    item: RenderItem;
    rootEl: HTMLElement;
    slotEl: HTMLElement | null;
    moreBtnEl: HTMLElement | null;
    editor: EmbeddedEditor | null;
    mounting: boolean;
    /** When the editor finished mounting (performance.now()). */
    mountedAt: number;
    /** The slot's current effective (possibly trim-clipped) height. */
    effHeight: number | null;
    /** Latest IntersectionObserver verdict: should this note be live? */
    wantsLive: boolean;
    unloadTimer: number | null;
    disposed: boolean;
}

function unitKey(unit: RenderItem): string {
    return unit.kind === "gap-run" ? unit.dates[0] : unit.date;
}

export class ContinuousJournalView extends ItemView {
    /** Active embedded MarkdownView; maintained by the setActiveLeaf patch. */
    editMode: MarkdownView | null = null;

    private items: TimelineItem[] = [];
    private units: RenderItem[] = [];
    private sections = new Map<string, DaySection>();
    private sectionByEl = new WeakMap<Element, DaySection>();
    private renderedCount = 0;
    private today = todayISO();
    /** Remembered note heights (by date), so re-renders keep scroll geometry. */
    private knownHeights = new Map<string, number>();
    /** Compact gap runs the user expanded (keyed by the run's newest date). */
    private expandedRuns = new Set<string>();
    /** Date of the day currently at the top of the viewport. */
    private currentDate: string | null = null;
    private scrollRaf = 0;
    private lastScrollTop = 0;
    /** performance.now() until which the user counts as scrolling upward. */
    private scrollingUpUntil = 0;

    private scrollerEl!: HTMLElement;
    private listEl!: HTMLElement;
    private sentinelEl!: HTMLElement;
    private hydrator: IntersectionObserver | null = null;
    private extender: IntersectionObserver | null = null;
    private sizer: ResizeObserver | null = null;
    private layoutWatcher: ResizeObserver | null = null;

    constructor(
        leaf: WorkspaceLeaf,
        private readonly plugin: ContinuousJournalPlugin
    ) {
        super(leaf);
        this.navigation = false;
    }

    getViewType(): string {
        return VIEW_TYPE;
    }

    getDisplayText(): string {
        return "Journal";
    }

    getIcon(): string {
        return "calendar-days";
    }

    async onOpen(): Promise<void> {
        this.contentEl.empty();
        this.contentEl.addClass("cj-view");
        this.scrollerEl = this.contentEl.createDiv({ cls: "cj-scroller" });
        this.listEl = this.scrollerEl.createDiv({ cls: "cj-list" });
        this.sentinelEl = this.scrollerEl.createDiv({ cls: "cj-sentinel" });

        this.hydrator = new IntersectionObserver(
            (entries) => this.onHydrationChange(entries),
            { root: this.scrollerEl, rootMargin: HYDRATE_MARGIN }
        );
        this.extender = new IntersectionObserver(
            (entries) => {
                if (entries.some((e) => e.isIntersecting)) this.fillViewport();
            },
            { root: this.scrollerEl, rootMargin: `${EXTEND_MARGIN_PX}px 0px` }
        );
        this.extender.observe(this.sentinelEl);
        this.sizer = new ResizeObserver((entries) =>
            this.onEditorResize(entries)
        );
        // The pane may have no size yet (background tab, plugin reload) —
        // start/extend rendering whenever the scroller's size changes.
        this.layoutWatcher = new ResizeObserver(() => this.fillViewport());
        this.layoutWatcher.observe(this.scrollerEl);

        // Track the Readable Line Length setting so headings and gap rows
        // align with the editor content column in both modes.
        this.applyViewClasses();
        this.registerEvent(
            this.app.workspace.on("css-change", () => this.applyViewClasses())
        );

        // Keep the file explorer highlight on the day being read, and track
        // scroll direction for the hydration-growth compensation below.
        this.registerDomEvent(this.scrollerEl, "scroll", () => {
            const top = this.scrollerEl.scrollTop;
            if (top < this.lastScrollTop) {
                this.scrollingUpUntil = performance.now() + 500;
            }
            this.lastScrollTop = top;
            if (this.scrollRaf) return;
            this.scrollRaf = requestAnimationFrame(() => {
                this.scrollRaf = 0;
                this.onScrollSettled();
            });
        });

        this.registerEvent(
            this.app.vault.on("create", (file) => {
                if (file instanceof TFile) this.onFileCreated(file);
            })
        );
        this.registerEvent(
            this.app.vault.on("delete", (file) => {
                if (file instanceof TFile) this.onFileDeleted(file);
            })
        );
        this.registerEvent(
            this.app.vault.on("rename", (file, oldPath) => {
                if (file instanceof TFile) this.onFileRenamed(file, oldPath);
            })
        );
        // Midnight rollover: a new "today" placeholder should appear.
        // (Also re-checks the readable-line-length setting as a fallback.)
        this.registerInterval(
            window.setInterval(() => {
                this.applyViewClasses();
                if (todayISO() !== this.today) this.reload();
            }, 60_000)
        );

        this.reload();
    }

    async onClose(): Promise<void> {
        if (this.scrollRaf) cancelAnimationFrame(this.scrollRaf);
        this.hydrator?.disconnect();
        this.extender?.disconnect();
        this.sizer?.disconnect();
        this.layoutWatcher?.disconnect();
        this.teardownSections();
        this.contentEl.empty();
    }

    /** Called by the plugin when settings change. */
    onSettingsChanged(layoutChanged: boolean): void {
        this.applyViewClasses();
        if (layoutChanged) {
            this.reload();
        } else {
            // Re-evaluate trim state of everything rendered.
            for (const section of new Set(this.sections.values())) {
                this.updateTrimState(section);
            }
        }
    }

    // ------------------------------------------------------------------ //
    // Timeline (re)construction

    /** Rebuild everything from the vault. Preserves the scroll date. */
    reload(): void {
        const anchorDate = this.firstVisibleDate();
        this.teardownSections();
        this.today = todayISO();
        this.applyViewClasses();

        if (!hasDailyNotesConfigured()) {
            this.items = [];
            this.units = [];
            this.listEl.createDiv({
                cls: "cj-empty",
                text: "Daily notes are not enabled. Turn on the core Daily Notes plugin (or Periodic Notes) to use the journal timeline.",
            });
            return;
        }

        this.items = buildTimeline(allNotesByDate(), this.today);
        this.units = this.buildUnits();
        this.fillViewport();
        if (anchorDate) this.scrollToDate(anchorDate);
    }

    /** Timeline items → render units, honoring the show-gaps setting. */
    private buildUnits(): RenderItem[] {
        const visibility = this.plugin.settings.showGaps;
        if (visibility === "none") {
            return this.items.filter(
                (item) => item.kind === "note" || item.date === this.today
            );
        }
        if (visibility === "all") return [...this.items];
        // Condensed: a run of more than 3 skipped days shows its first and
        // last day with a clickable "…" for the middle.
        return collapseGapRuns(
            this.items,
            4,
            (date) => date === this.today
        ).flatMap((unit): RenderItem[] => {
            if (unit.kind !== "gap-run") return [unit];
            if (unit.dates.some((date) => this.expandedRuns.has(date))) {
                return unit.dates.map(
                    (date): TimelineItem => ({ kind: "gap", date })
                );
            }
            const first = unit.dates[0];
            const last = unit.dates[unit.dates.length - 1];
            return [
                { kind: "gap", date: first },
                { kind: "gap-run", dates: unit.dates.slice(1, -1) },
                { kind: "gap", date: last },
            ];
        });
    }

    /** Mirror settings and editor config as classes on the view. */
    private applyViewClasses(): void {
        const { settings } = this.plugin;
        this.contentEl.toggleClass(
            "cj-readable",
            this.app.vault.getConfig("readableLineLength") !== false
        );
        this.contentEl.toggleClass("cj-sticky-titles", settings.stickyTitles);
        this.contentEl.toggleClass("cj-trim", settings.trimNotes);
        for (const style of ["ghost", "subtle", "outlined"]) {
            this.contentEl.toggleClass(
                `cj-gaps-${style}`,
                settings.gapDisplay === style
            );
        }
        this.contentEl.style.setProperty(
            "--cj-trim-height",
            `${settings.trimHeight}px`
        );
    }

    private teardownSections(): void {
        // Drop all observations at once; sections re-observe as they render.
        this.hydrator?.disconnect();
        for (const section of new Set(this.sections.values())) {
            section.disposed = true;
            if (section.unloadTimer !== null) {
                window.clearTimeout(section.unloadTimer);
            }
            this.dehydrate(section, true);
        }
        this.sections.clear();
        this.renderedCount = 0;
        this.listEl.empty();
    }

    /**
     * The view can be mounted while its pane has no size (background tab,
     * plugin reload). Rendering or hydrating then is meaningless — geometry
     * checks all pass at 0×0 and the whole vault would mount at once.
     * The layoutWatcher re-kicks everything once the pane becomes visible.
     */
    private hasLayout(): boolean {
        return this.scrollerEl.clientHeight > 0;
    }

    onResize(): void {
        this.applyViewClasses();
        if (this.hasLayout()) this.fillViewport();
    }

    /** Append day sections until the sentinel is comfortably below view. */
    private fillViewport(): void {
        if (!this.hasLayout()) return;
        let guard = 0;
        while (this.renderedCount < this.units.length && guard++ < 200) {
            const sentinel = this.sentinelEl.getBoundingClientRect();
            const root = this.scrollerEl.getBoundingClientRect();
            if (sentinel.top > root.bottom + EXTEND_MARGIN_PX) break;
            this.renderChunk();
        }
        this.sentinelEl.toggleClass(
            "cj-done",
            this.renderedCount >= this.units.length
        );
    }

    private renderChunk(): void {
        const end = Math.min(
            this.renderedCount + CHUNK_UNITS,
            this.units.length
        );
        for (let i = this.renderedCount; i < end; i++) {
            const unit = this.units[i];
            const section: DaySection = {
                item: unit,
                rootEl: this.listEl.createDiv(),
                slotEl: null,
                moreBtnEl: null,
                editor: null,
                mounting: false,
                mountedAt: 0,
                effHeight: null,
                wantsLive: false,
                unloadTimer: null,
                disposed: false,
            };
            if (unit.kind === "gap-run") {
                for (const date of unit.dates) {
                    this.sections.set(date, section);
                }
            } else {
                this.sections.set(unit.date, section);
            }
            this.renderSection(section);
        }
        this.renderedCount = end;
    }

    /** (Re)build one day section's DOM to match its current item kind. */
    private renderSection(section: DaySection): void {
        this.dehydrate(section, true);
        this.hydrator?.unobserve(section.rootEl);
        section.rootEl.empty();
        section.slotEl = null;
        section.moreBtnEl = null;
        this.sectionByEl.set(section.rootEl, section);

        const { item } = section;
        if (item.kind === "gap-run") {
            this.renderGapRun(section, item.dates);
            return;
        }
        if (item.kind === "gap") {
            this.renderGap(section, item.date);
            return;
        }
        this.renderNote(section, item.date, item.path);
    }

    private renderGap(section: DaySection, date: string): void {
        const ghost = this.plugin.settings.gapDisplay === "ghost";
        const isToday = date === this.today;
        section.rootEl.className = ghost
            ? "cj-day cj-gap cj-gap-ghost"
            : "cj-day cj-gap";
        if (isToday) section.rootEl.addClass("cj-today");
        section.rootEl.setAttribute("role", "button");
        section.rootEl.setAttribute("tabindex", "0");
        section.rootEl.setAttribute(
            "aria-label",
            `Create daily note for ${date}`
        );
        if (ghost) {
            // Looks like a regular day heading, greyed out.
            const heading = section.rootEl.createDiv({ cls: "cj-heading" });
            const inner = heading.createDiv({ cls: "cj-heading-inner" });
            inner.createSpan({
                cls: "cj-heading-date",
                text: this.noteLabel(date),
            });
            const createBtn = inner.createSpan({
                cls: "cj-create-button clickable-icon",
                attr: { "aria-label": "Create note" },
            });
            setIcon(createBtn, "lucide-plus");
        } else {
            const inner = section.rootEl.createDiv({ cls: "cj-gap-inner" });
            inner.createSpan({
                cls: "cj-gap-date",
                text: this.gapLabel(date),
            });
            inner.createSpan({ cls: "cj-gap-action", text: "create" });
        }
        const create = () => void this.createGapNote(section);
        section.rootEl.addEventListener("click", create);
        section.rootEl.addEventListener("keydown", (evt) => {
            if (evt.key === "Enter" || evt.key === " ") {
                evt.preventDefault();
                create();
            }
        });
    }

    private renderGapRun(section: DaySection, dates: string[]): void {
        section.rootEl.className = "cj-day cj-gap-run";
        section.rootEl.setAttribute("role", "button");
        section.rootEl.setAttribute("tabindex", "0");
        section.rootEl.setAttribute(
            "aria-label",
            `Show ${dates.length} more skipped days`
        );
        const newest = dates[0];
        const oldest = dates[dates.length - 1];
        const inner = section.rootEl.createDiv({ cls: "cj-gap-run-inner" });
        inner.createSpan({
            cls: "cj-gap-run-count",
            text: `⋯ ${dates.length} more days`,
        });
        inner.createSpan({
            cls: "cj-gap-run-range",
            text: `${this.gapLabel(oldest)} – ${this.gapLabel(newest)}`,
        });
        const expand = () => {
            this.expandedRuns.add(dates[0]);
            this.reload();
        };
        section.rootEl.addEventListener("click", expand);
        section.rootEl.addEventListener("keydown", (evt) => {
            if (evt.key === "Enter" || evt.key === " ") {
                evt.preventDefault();
                expand();
            }
        });
    }

    private renderNote(
        section: DaySection,
        date: string,
        path: string
    ): void {
        section.rootEl.className = "cj-day cj-note";
        if (date === this.today) section.rootEl.addClass("cj-today");
        const heading = section.rootEl.createDiv({ cls: "cj-heading" });
        const headingInner = heading.createDiv({ cls: "cj-heading-inner" });
        headingInner.createSpan({
            cls: "cj-heading-date",
            text: this.noteLabel(date),
        });
        const openBtn = headingInner.createSpan({
            cls: "cj-open-button clickable-icon",
            attr: { "aria-label": "Open in tab" },
        });
        setIcon(openBtn, "lucide-maximize-2");
        openBtn.addEventListener("click", () => {
            const file = this.app.vault.getAbstractFileByPath(path);
            if (file instanceof TFile) {
                // An explicit open must not be redirected back to us.
                this.plugin.bypassOpenRedirect = true;
                try {
                    void this.app.workspace.getLeaf("tab").openFile(file);
                } finally {
                    window.setTimeout(() => {
                        this.plugin.bypassOpenRedirect = false;
                    }, 50);
                }
            }
        });

        section.slotEl = section.rootEl.createDiv({
            cls: `cj-editor-slot ${EMBED_CLASS}`,
        });
        const height = this.knownHeights.get(date);
        section.slotEl.style.minHeight = `${height ?? FALLBACK_NOTE_HEIGHT}px`;

        const moreRow = section.rootEl.createDiv({ cls: "cj-more" });
        section.moreBtnEl = moreRow.createSpan({
            cls: "cj-more-btn clickable-icon",
            attr: { role: "button", tabindex: "0" },
        });
        section.moreBtnEl.addEventListener("click", () => {
            const collapsing = section.rootEl.hasClass("cj-expanded");
            // Decide from the pre-toggle position: updateTrimState's own
            // scroll compensation shifts things around during the change.
            const wasAboveTop =
                section.rootEl.getBoundingClientRect().top <
                this.scrollerEl.getBoundingClientRect().top;
            section.rootEl.toggleClass("cj-expanded", !collapsing);
            this.updateTrimState(section);
            if (collapsing && wasAboveTop) {
                // Folding from deep inside a long note: land on the folded
                // note's top instead of an arbitrary point of the timeline.
                this.scrollerEl.scrollTop =
                    section.rootEl.offsetTop - this.listEl.offsetTop;
                this.lastScrollTop = this.scrollerEl.scrollTop;
            }
        });

        this.updateTrimState(section);
        // Observing triggers an initial callback, which hydrates when visible.
        this.hydrator?.observe(section.rootEl);
    }

    // ------------------------------------------------------------------ //
    // Editor hydration

    private onHydrationChange(entries: IntersectionObserverEntry[]): void {
        for (const entry of entries) {
            const section = this.sectionByEl.get(entry.target);
            if (!section || section.item.kind !== "note") continue;
            section.wantsLive = entry.isIntersecting;
            if (entry.isIntersecting) {
                if (section.unloadTimer !== null) {
                    window.clearTimeout(section.unloadTimer);
                    section.unloadTimer = null;
                }
                void this.hydrate(section);
            } else {
                this.scheduleDehydrate(section);
            }
        }
    }

    private async hydrate(section: DaySection): Promise<void> {
        if (
            section.editor ||
            section.mounting ||
            section.disposed ||
            section.item.kind !== "note" ||
            !section.slotEl ||
            !this.hasLayout()
        ) {
            return;
        }
        const file = this.app.vault.getAbstractFileByPath(section.item.path);
        if (!(file instanceof TFile)) return;

        section.mounting = true;
        const editor = new EmbeddedEditor(this.app, this.leaf);
        try {
            await editor.mount(section.slotEl, file);
        } catch (error) {
            console.error("Continuous Journal: failed to embed editor", error);
            editor.unmount();
            section.mounting = false;
            return;
        }
        section.mounting = false;

        // The world may have changed while the editor was loading.
        if (section.disposed || section.item.kind !== "note") {
            editor.unmount();
            return;
        }
        section.editor = editor;
        section.mountedAt = performance.now();
        if (editor.containerEl) {
            this.sectionByEl.set(editor.containerEl, section);
            this.sizer?.observe(editor.containerEl);
        }
        if (!section.wantsLive) this.scheduleDehydrate(section);
    }

    private scheduleDehydrate(section: DaySection): void {
        if (section.unloadTimer !== null) {
            window.clearTimeout(section.unloadTimer);
        }
        section.unloadTimer = window.setTimeout(() => {
            section.unloadTimer = null;
            if (!section.wantsLive) this.dehydrate(section);
        }, DEHYDRATE_DELAY_MS);
    }

    private dehydrate(section: DaySection, force = false): void {
        if (!section.editor) return;
        // Never tear down the editor the user is typing in.
        if (
            !force &&
            !section.disposed &&
            section.editor.markdownView === this.editMode
        ) {
            return;
        }
        const el = section.editor.containerEl;
        if (el) this.sizer?.unobserve(el);
        section.editor.unmount();
        section.editor = null;
        // Pin the freed space so the scroll position doesn't jump.
        this.updateTrimState(section);
    }

    private onEditorResize(entries: ResizeObserverEntry[]): void {
        for (const entry of entries) {
            const section = this.sectionByEl.get(entry.target);
            if (!section || !section.slotEl || !section.editor) continue;
            if (section.item.kind !== "note") continue;
            const height = entry.contentRect.height;
            if (height <= 0) continue;
            // CM6 grows the editor as it measures content; during the first
            // moments after mount, ignore shrinks (partial measurements)
            // so held space isn't churned.
            const prev = this.knownHeights.get(section.item.date);
            if (
                prev !== undefined &&
                height < prev &&
                performance.now() - section.mountedAt < 1000
            ) {
                continue;
            }
            this.knownHeights.set(section.item.date, height);
            this.updateTrimState(section);
        }
    }

    /** Sync a note section's pinned height, trim classes, and more-button. */
    private updateTrimState(section: DaySection): void {
        if (section.item.kind !== "note" || !section.slotEl) return;
        const height =
            this.knownHeights.get(section.item.date) ?? FALLBACK_NOTE_HEIGHT;
        const { trimNotes, trimHeight } = this.plugin.settings;
        const overflows = trimNotes && height > trimHeight;
        section.rootEl.toggleClass("cj-overflow", overflows);
        if (!overflows) section.rootEl.removeClass("cj-expanded");
        const expanded = section.rootEl.hasClass("cj-expanded");
        const effective = overflows && !expanded ? trimHeight : height;
        section.slotEl.style.minHeight = `${effective}px`;
        // Editors grow while CM6 measures; when that happens above the
        // reader, compensate the scroll position (manual scroll anchoring):
        // - always, for sections entirely above the viewport;
        // - while scrolling UP, also for the section straddling the top
        //   edge — anchoring its bottom makes it reveal gradually instead
        //   of jumping into view as it hydrates.
        const previous = section.effHeight;
        section.effHeight = effective;
        if (previous !== null && effective !== previous) {
            const rect = section.rootEl.getBoundingClientRect();
            const scrollerRect = this.scrollerEl.getBoundingClientRect();
            const fullyAbove = rect.bottom < scrollerRect.top;
            const straddlingWhileScrollingUp =
                rect.top < scrollerRect.top &&
                performance.now() < this.scrollingUpUntil;
            if (fullyAbove || straddlingWhileScrollingUp) {
                this.scrollerEl.scrollTop += effective - previous;
                this.lastScrollTop = this.scrollerEl.scrollTop;
            }
        }
        if (section.moreBtnEl) {
            setIcon(
                section.moreBtnEl,
                expanded ? "lucide-chevrons-down-up" : "lucide-chevrons-up-down"
            );
            const label = expanded ? "Collapse note" : "Show full note";
            section.moreBtnEl.setAttribute("aria-label", label);
            section.moreBtnEl.setAttribute("title", label);
        }
    }

    // ------------------------------------------------------------------ //
    // Scroll tracking: explorer highlight follows the day being read

    private onScrollSettled(): void {
        const date = this.topVisibleDate();
        if (!date || date === this.currentDate) return;
        this.currentDate = date;
        this.syncActiveNote();
    }

    private syncActiveNote(): void {
        if (this.plugin.settings.explorerSync === "off") return;
        if (!this.currentDate) return;
        const section = this.sections.get(this.currentDate);
        if (!section || section.item.kind !== "note") return;
        const leaf = section.editor?.leaf;
        if (!leaf) return;
        // Don't steal the active-editor role while the user is typing in
        // some other embedded note.
        const active = document.activeElement;
        if (active && active.closest(`.${EMBED_CLASS}`)) return;
        this.app.workspace.setActiveLeaf(leaf, { focus: false });
        // setActiveLeaf resolves to the same host leaf every time, so
        // active-file listeners (e.g. the file explorer's highlight) don't
        // notice the change — announce it explicitly.
        const file = this.app.vault.getAbstractFileByPath(section.item.path);
        if (file instanceof TFile) {
            this.app.workspace.trigger("file-open", file);
        }
    }

    /** Date of the section at the top of the viewport (O(1) via hit-test). */
    private topVisibleDate(): string | null {
        const rect = this.scrollerEl.getBoundingClientRect();
        const el = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + 8
        );
        const dayEl = el?.closest(".cj-day");
        if (dayEl) {
            const section = this.sectionByEl.get(dayEl);
            if (section) return unitKey(section.item);
        }
        return this.firstVisibleDate();
    }

    // ------------------------------------------------------------------ //
    // Gap-day creation and vault reconciliation

    private async createGapNote(section: DaySection): Promise<void> {
        if (section.item.kind !== "gap" || section.disposed) return;
        const date = section.item.date;
        try {
            const file = await createNoteForDate(date);
            this.adoptNote(date, file.path);
            const adopted = this.sections.get(date);
            if (adopted) {
                await this.hydrate(adopted);
                if (adopted.editor?.leaf) {
                    // Routes through the setActiveLeaf patch, which records
                    // the embedded view as the active editor.
                    this.app.workspace.setActiveLeaf(adopted.editor.leaf, {
                        focus: true,
                    });
                    adopted.editor.markdownView?.editor?.focus();
                }
            }
        } catch (error) {
            console.error("Continuous Journal: create failed", error);
            new Notice(`Could not create the daily note for ${date}.`);
        }
    }

    private onFileCreated(file: TFile): void {
        const date = dateOfFile(file);
        if (date) this.adoptNote(date, file.path);
    }

    private onFileDeleted(file: TFile): void {
        const index = this.items.findIndex(
            (item) => item.kind === "note" && item.path === file.path
        );
        if (index === -1) return;
        const date = this.items[index].date;
        this.items[index] = { kind: "gap", date };
        const section = this.sections.get(date);
        // Gap grouping may change around the demoted day; rebuild unless
        // every skipped day renders individually.
        if (!section || this.plugin.settings.showGaps !== "all") {
            this.reload();
            return;
        }
        section.item = this.items[index];
        this.units = this.buildUnits();
        this.renderSection(section);
    }

    private onFileRenamed(file: TFile, oldPath: string): void {
        const wasInTimeline = this.items.some(
            (item) => item.kind === "note" && item.path === oldPath
        );
        const isDailyNote = dateOfFile(file) !== null;
        if (wasInTimeline || isDailyNote) this.reload();
    }

    /** Idempotently turn the day into a note item (re-rendering if shown). */
    private adoptNote(date: string, path: string): void {
        const index = timelineIndexOf(this.items, date);
        if (index === -1) {
            // Outside the current bounds (new oldest note, future note…).
            this.reload();
            return;
        }
        const existing = this.items[index];
        if (existing.kind === "note" && existing.path === path) return;
        this.items[index] = { kind: "note", date, path };
        const section = this.sections.get(date);
        if (!section || section.item.kind === "gap-run") {
            // Not rendered yet, hidden, or buried in a collapsed run.
            this.reload();
            return;
        }
        section.item = this.items[index];
        this.units = this.buildUnits();
        this.renderSection(section);
    }

    // ------------------------------------------------------------------ //
    // Scroll helpers and labels

    private firstVisibleDate(): string | null {
        if (!this.scrollerEl) return null;
        const top = this.scrollerEl.getBoundingClientRect().top;
        for (const child of Array.from(this.listEl.children)) {
            const section = this.sectionByEl.get(child);
            if (!section) continue;
            if (child.getBoundingClientRect().bottom > top) {
                return unitKey(section.item);
            }
        }
        return null;
    }

    scrollToDate(date: string): void {
        if (timelineIndexOf(this.items, date) === -1) return;
        let guard = 0;
        while (
            !this.sections.has(date) &&
            this.renderedCount < this.units.length &&
            guard++ < 100
        ) {
            const last = this.units[this.renderedCount - 1];
            if (last) {
                const oldest =
                    last.kind === "gap-run"
                        ? last.dates[last.dates.length - 1]
                        : last.date;
                if (oldest < date) break; // passed it (hidden mode)
            }
            this.renderChunk();
        }
        const section = this.sections.get(date);
        if (!section) return;
        const align = () => {
            this.scrollerEl.scrollTop =
                section.rootEl.offsetTop - this.listEl.offsetTop;
        };
        align();
        // Editors hydrating around the target grow as CM6 measures them,
        // shifting the target; re-align once they have settled.
        window.setTimeout(align, 400);
    }

    private noteLabel(date: string): string {
        return formatDate(date, "dddd, LL");
    }

    private gapLabel(date: string): string {
        return formatDate(date, "ddd, ll");
    }
}
