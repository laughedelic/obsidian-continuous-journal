import { describe, expect, it } from "vitest";
import {
    addDays,
    buildTimeline,
    collapseGapRuns,
    daysBetween,
    isValidDate,
    timelineBounds,
    timelineIndexOf,
    type TimelineItem,
} from "../src/timeline";

describe("isValidDate", () => {
    it("accepts real ISO dates", () => {
        expect(isValidDate("2026-07-08")).toBe(true);
        expect(isValidDate("2024-02-29")).toBe(true); // leap day
        expect(isValidDate("1999-12-31")).toBe(true);
    });

    it("rejects malformed or impossible dates", () => {
        expect(isValidDate("2026-7-8")).toBe(false);
        expect(isValidDate("2026-02-30")).toBe(false);
        expect(isValidDate("2025-02-29")).toBe(false); // not a leap year
        expect(isValidDate("2026-13-01")).toBe(false);
        expect(isValidDate("garbage")).toBe(false);
        expect(isValidDate("")).toBe(false);
    });
});

describe("addDays", () => {
    it("steps across month boundaries", () => {
        expect(addDays("2026-07-01", -1)).toBe("2026-06-30");
        expect(addDays("2026-06-30", 1)).toBe("2026-07-01");
    });

    it("steps across year boundaries", () => {
        expect(addDays("2026-01-01", -1)).toBe("2025-12-31");
        expect(addDays("2025-12-31", 1)).toBe("2026-01-01");
    });

    it("handles leap years", () => {
        expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
        expect(addDays("2024-03-01", -1)).toBe("2024-02-29");
        expect(addDays("2025-02-28", 1)).toBe("2025-03-01");
    });

    it("handles large deltas", () => {
        expect(addDays("2026-07-08", -365)).toBe("2025-07-08");
        expect(addDays("2024-01-01", 366)).toBe("2025-01-01"); // leap year
    });
});

describe("daysBetween", () => {
    it("is positive when the second date is later", () => {
        expect(daysBetween("2026-07-01", "2026-07-08")).toBe(7);
        expect(daysBetween("2026-07-08", "2026-07-01")).toBe(-7);
        expect(daysBetween("2026-07-08", "2026-07-08")).toBe(0);
    });

    it("spans years", () => {
        expect(daysBetween("2025-07-08", "2026-07-08")).toBe(365);
        expect(daysBetween("2023-07-08", "2024-07-08")).toBe(366); // leap
    });
});

describe("timelineBounds", () => {
    it("spans oldest note to today", () => {
        expect(
            timelineBounds(["2026-07-01", "2026-06-15"], "2026-07-08")
        ).toEqual({ newest: "2026-07-08", oldest: "2026-06-15" });
    });

    it("extends past today for future-dated notes", () => {
        expect(timelineBounds(["2026-07-20"], "2026-07-08")).toEqual({
            newest: "2026-07-20",
            oldest: "2026-07-08",
        });
    });

    it("collapses to today with no notes", () => {
        expect(timelineBounds([], "2026-07-08")).toEqual({
            newest: "2026-07-08",
            oldest: "2026-07-08",
        });
    });

    it("ignores invalid and out-of-sanity-range dates", () => {
        expect(
            timelineBounds(
                ["not-a-date", "0002-01-01", "9999-01-01", "2026-07-01"],
                "2026-07-08"
            )
        ).toEqual({ newest: "2026-07-08", oldest: "2026-07-01" });
    });
});

function notes(...entries: string[]): Map<string, string> {
    return new Map(entries.map((date) => [date, `journal/${date}.md`]));
}

describe("buildTimeline", () => {
    it("renders every day exactly once, newest first, gaps included", () => {
        const items = buildTimeline(
            notes("2026-07-05", "2026-07-08"),
            "2026-07-08"
        );
        expect(items.map((i) => [i.kind, i.date])).toEqual([
            ["note", "2026-07-08"],
            ["gap", "2026-07-07"],
            ["gap", "2026-07-06"],
            ["note", "2026-07-05"],
        ]);
    });

    it("keeps note paths", () => {
        const items = buildTimeline(notes("2026-07-08"), "2026-07-08");
        expect(items[0]).toEqual({
            kind: "note",
            date: "2026-07-08",
            path: "journal/2026-07-08.md",
        });
    });

    it("puts a gap for today at the top when today has no note", () => {
        const items = buildTimeline(notes("2026-07-06"), "2026-07-08");
        expect(items[0]).toEqual({ kind: "gap", date: "2026-07-08" });
        expect(items).toHaveLength(3);
    });

    it("is a single today-gap for an empty vault", () => {
        expect(buildTimeline(notes(), "2026-07-08")).toEqual([
            { kind: "gap", date: "2026-07-08" },
        ]);
    });

    it("includes future-dated notes above today", () => {
        const items = buildTimeline(
            notes("2026-07-10", "2026-07-08"),
            "2026-07-08"
        );
        expect(items.map((i) => [i.kind, i.date])).toEqual([
            ["note", "2026-07-10"],
            ["gap", "2026-07-09"],
            ["note", "2026-07-08"],
        ]);
    });

    it("covers multi-year spans without drift", () => {
        const items = buildTimeline(notes("2023-01-01"), "2026-07-08");
        expect(items).toHaveLength(daysBetween("2023-01-01", "2026-07-08") + 1);
        expect(items[items.length - 1].date).toBe("2023-01-01");
        // Contiguity: consecutive items are exactly one day apart.
        for (let i = 1; i < items.length; i += 500) {
            expect(daysBetween(items[i].date, items[i - 1].date)).toBe(1);
        }
    });

    it("survives a corrupt far-past date without exploding", () => {
        const map = notes("2026-07-01");
        map.set("0202-01-01", "journal/0202-01-01.md");
        const items = buildTimeline(map, "2026-07-08");
        expect(items).toHaveLength(8);
    });
});

describe("timelineIndexOf", () => {
    const items: TimelineItem[] = buildTimeline(
        notes("2026-07-05"),
        "2026-07-08"
    );

    it("locates dates by offset from the newest item", () => {
        expect(timelineIndexOf(items, "2026-07-08")).toBe(0);
        expect(timelineIndexOf(items, "2026-07-05")).toBe(3);
        expect(items[timelineIndexOf(items, "2026-07-06")].date).toBe(
            "2026-07-06"
        );
    });

    it("returns -1 outside the timeline", () => {
        expect(timelineIndexOf(items, "2026-07-09")).toBe(-1);
        expect(timelineIndexOf(items, "2026-07-04")).toBe(-1);
        expect(timelineIndexOf([], "2026-07-08")).toBe(-1);
    });
});

describe("collapseGapRuns", () => {
    const gap = (date: string) => ({ kind: "gap", date }) as const;
    const note = (date: string) =>
        ({ kind: "note", date, path: `journal/${date}.md` }) as const;

    it("collapses runs of >= minRun consecutive gaps", () => {
        const items = [
            note("2026-07-08"),
            gap("2026-07-07"),
            gap("2026-07-06"),
            gap("2026-07-05"),
            note("2026-07-04"),
        ];
        expect(collapseGapRuns(items)).toEqual([
            items[0],
            { kind: "gap-run", dates: ["2026-07-07", "2026-07-06", "2026-07-05"] },
            items[4],
        ]);
    });

    it("keeps single gaps as-is", () => {
        const items = [note("2026-07-08"), gap("2026-07-07"), note("2026-07-06")];
        expect(collapseGapRuns(items)).toEqual(items);
    });

    it("flushes a trailing run", () => {
        const items = [note("2026-07-08"), gap("2026-07-07"), gap("2026-07-06")];
        expect(collapseGapRuns(items)).toEqual([
            items[0],
            { kind: "gap-run", dates: ["2026-07-07", "2026-07-06"] },
        ]);
    });

    it("keepSolo dates break runs and stay individual", () => {
        const items = [
            gap("2026-07-08"),
            gap("2026-07-07"),
            gap("2026-07-06"),
            note("2026-07-05"),
        ];
        const out = collapseGapRuns(items, 2, (d) => d === "2026-07-08");
        expect(out).toEqual([
            gap("2026-07-08"),
            { kind: "gap-run", dates: ["2026-07-07", "2026-07-06"] },
            items[3],
        ]);
    });

    it("respects a custom minRun", () => {
        const items = [note("2026-07-08"), gap("2026-07-07"), gap("2026-07-06")];
        expect(collapseGapRuns(items, 3)).toEqual(items);
    });
});
