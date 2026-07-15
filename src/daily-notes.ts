/**
 * Thin adapter around obsidian-daily-notes-interface, so the rest of the
 * plugin only speaks ISO date strings and TFiles. This library reads the
 * user's core Daily Notes / Periodic Notes settings (folder, format,
 * template), so note creation matches their configuration with zero own
 * config.
 */
import { Notice, TFile, moment } from "obsidian";
import {
    appHasDailyNotesPluginLoaded,
    createDailyNote,
    getAllDailyNotes,
    getDateFromFile,
} from "obsidian-daily-notes-interface";

const ISO = "YYYY-MM-DD";

// Obsidian types its moment export as a namespace (`typeof Moment`), which
// loses the callable signature; the runtime export is the callable moment
// function, so re-cast it to that shape. Borrowing the signature from
// `moment.utc` (a regular named export on that same namespace, so still
// sourced from "obsidian") avoids importing types straight from the
// "moment" package, which Obsidian only bundles, not exposes directly.
type MomentFn = typeof moment.utc;
const momentFn = moment as unknown as MomentFn;

export function todayISO(): string {
    return momentFn().format(ISO);
}

/** Format an ISO date with a moment format string (locale-aware). */
export function formatDate(dateISO: string, format: string): string {
    return momentFn(dateISO, ISO).format(format);
}

export function hasDailyNotesConfigured(): boolean {
    return appHasDailyNotesPluginLoaded();
}

/** ISO date of a daily note file, or null when it isn't one. */
export function dateOfFile(file: TFile): string | null {
    const m = getDateFromFile(file, "day");
    return m ? m.format(ISO) : null;
}

/** All daily notes in the vault, keyed by ISO date. */
export function allNotesByDate(): Map<string, string> {
    const byDate = new Map<string, string>();
    let all: Record<string, TFile>;
    try {
        all = getAllDailyNotes();
    } catch (error) {
        console.error("Continuous Journal: failed to list daily notes", error);
        new Notice(
            "Continuous Journal: cannot read daily notes — check the Daily Notes folder setting."
        );
        return byDate;
    }
    for (const file of Object.values(all)) {
        if (!(file instanceof TFile)) continue;
        const date = dateOfFile(file);
        if (date) byDate.set(date, file.path);
    }
    return byDate;
}

/** Create the daily note for a date, respecting folder/format/template. */
export async function createNoteForDate(dateISO: string): Promise<TFile> {
    const file = await createDailyNote(momentFn(dateISO, ISO));
    if (!file) {
        throw new Error(`Could not create the daily note for ${dateISO}.`);
    }
    return file;
}
