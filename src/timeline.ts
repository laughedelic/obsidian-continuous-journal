/**
 * Pure timeline model: given the set of existing daily-note dates, produce the
 * full day-by-day sequence (newest first) with missing days as "gap" items.
 *
 * Dates are ISO strings ("YYYY-MM-DD") throughout — no Date/moment objects
 * cross this module's boundary, so it stays trivially testable.
 */

export interface NoteItem {
    kind: "note";
    date: string;
    path: string;
}

export interface GapItem {
    kind: "gap";
    date: string;
}

export type TimelineItem = NoteItem | GapItem;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Strict ISO-date check: shape AND calendar validity (rejects 2026-02-30). */
export function isValidDate(date: string): boolean {
    if (!DATE_RE.test(date)) return false;
    const d = new Date(date + "T00:00:00Z");
    return !Number.isNaN(d.getTime()) && toISO(d) === date;
}

function toISO(d: Date): string {
    return d.toISOString().slice(0, 10);
}

/** date + delta days (delta may be negative), in UTC — immune to DST. */
export function addDays(date: string, delta: number): string {
    const d = new Date(date + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + delta);
    return toISO(d);
}

/** Whole days from `a` to `b` (positive when b is later). */
export function daysBetween(a: string, b: string): number {
    const ms =
        new Date(b + "T00:00:00Z").getTime() -
        new Date(a + "T00:00:00Z").getTime();
    return Math.round(ms / 86_400_000);
}

export interface TimelineOptions {
    /** Ignore note dates further in the past than this (corrupt-parse guard). */
    maxPastDays?: number;
    /** Ignore note dates further in the future than this. */
    maxFutureDays?: number;
}

const DEFAULT_OPTIONS: Required<TimelineOptions> = {
    maxPastDays: 36_525, // ~100 years
    maxFutureDays: 3_660, // ~10 years
};

export interface TimelineBounds {
    newest: string;
    oldest: string;
}

/**
 * The timeline spans from the oldest existing note up to today — or further,
 * when future-dated notes exist. With no notes at all it is just today.
 * Dates outside sanity bounds (relative to today) are ignored so one
 * mis-parsed filename can't explode the timeline to a million rows.
 */
export function timelineBounds(
    noteDates: Iterable<string>,
    today: string,
    options?: TimelineOptions
): TimelineBounds {
    const opts = { ...DEFAULT_OPTIONS, ...options };
    let newest = today;
    let oldest = today;
    for (const date of noteDates) {
        if (!isValidDate(date)) continue;
        const offset = daysBetween(today, date);
        if (offset > opts.maxFutureDays || -offset > opts.maxPastDays) continue;
        if (date > newest) newest = date;
        if (date < oldest) oldest = date;
    }
    return { newest, oldest };
}

/**
 * Build the full timeline, newest day first. Every calendar day in
 * [oldest, newest] appears exactly once: as a note when one exists for that
 * date, as a gap otherwise.
 */
export function buildTimeline(
    notesByDate: ReadonlyMap<string, string>,
    today: string,
    options?: TimelineOptions
): TimelineItem[] {
    const { newest, oldest } = timelineBounds(
        notesByDate.keys(),
        today,
        options
    );
    const items: TimelineItem[] = [];
    for (let date = newest; date >= oldest; date = addDays(date, -1)) {
        const path = notesByDate.get(date);
        items.push(
            path !== undefined
                ? { kind: "note", date, path }
                : { kind: "gap", date }
        );
    }
    return items;
}

/** A run of consecutive gap days, newest first. */
export interface GapRunItem {
    kind: "gap-run";
    /** Dates in the run, descending (newest first). Always length >= 2. */
    dates: string[];
}

export type RenderItem = TimelineItem | GapRunItem;

/**
 * Collapse runs of `minRun`-or-more consecutive gap days into single
 * "gap-run" items. Dates for which `keepSolo` returns true (e.g. today)
 * break runs and stay individual rows.
 */
export function collapseGapRuns(
    items: readonly TimelineItem[],
    minRun = 2,
    keepSolo: (date: string) => boolean = () => false
): RenderItem[] {
    const out: RenderItem[] = [];
    let run: GapItem[] = [];
    const flush = () => {
        if (run.length >= minRun) {
            out.push({ kind: "gap-run", dates: run.map((g) => g.date) });
        } else {
            out.push(...run);
        }
        run = [];
    };
    for (const item of items) {
        if (item.kind === "gap" && !keepSolo(item.date)) {
            run.push(item);
        } else {
            flush();
            out.push(item);
        }
    }
    flush();
    return out;
}

/**
 * Index of `date` in a timeline built with these bounds (0 = newest).
 * Returns -1 when the date falls outside the timeline.
 */
export function timelineIndexOf(
    items: readonly TimelineItem[],
    date: string
): number {
    if (items.length === 0) return -1;
    const idx = daysBetween(date, items[0].date);
    if (idx < 0 || idx >= items.length) return -1;
    return idx;
}
