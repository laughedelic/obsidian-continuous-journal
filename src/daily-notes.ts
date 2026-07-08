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

// Obsidian types its moment export as a namespace, but the runtime export is
// the callable moment function.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const momentFn = moment as unknown as (input?: string, format?: string) => any;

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
    // The library ships its own obsidian typings; the runtime objects are
    // identical, hence the casts.
    const m = getDateFromFile(file as never, "day");
    return m ? m.format(ISO) : null;
}

/** All daily notes in the vault, keyed by ISO date. */
export function allNotesByDate(): Map<string, string> {
    const byDate = new Map<string, string>();
    let all: Record<string, unknown>;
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
    return file as unknown as TFile;
}
