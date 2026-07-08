#!/usr/bin/env node
/**
 * Generate a synthetic daily-notes folder for perf testing:
 *   node scripts/gen-test-vault.mjs <target-folder> [years=5] [density=0.7]
 *
 * Writes YYYY-MM-DD.md files going back <years> from today, keeping each day
 * with probability <density>. ~5% of kept notes are large (hundreds of lines).
 * Point it at a folder inside a throwaway vault's daily-notes location.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const [target, yearsArg, densityArg] = process.argv.slice(2);
if (!target) {
    console.error(
        "Usage: node scripts/gen-test-vault.mjs <target-folder> [years=5] [density=0.7]"
    );
    process.exit(1);
}
const years = Number(yearsArg ?? 5);
const density = Number(densityArg ?? 0.7);
mkdirSync(target, { recursive: true });

const iso = (d) => d.toISOString().slice(0, 10);
const day = new Date();
const totalDays = Math.round(years * 365.25);
let written = 0;

for (let i = 0; i < totalDays; i++) {
    const date = iso(day);
    day.setUTCDate(day.getUTCDate() - 1);
    if (Math.random() > density) continue;

    const big = Math.random() < 0.05;
    const paragraphs = big ? 150 : 1 + Math.floor(Math.random() * 8);
    const lines = [`# ${date}`, ""];
    for (let p = 0; p < paragraphs; p++) {
        lines.push(
            `- Entry ${p + 1}: lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore.`
        );
        if (big && p % 10 === 0) lines.push("", `## Section ${p / 10}`, "");
    }
    writeFileSync(join(target, `${date}.md`), lines.join("\n"));
    written++;
}

console.log(`Wrote ${written} daily notes over ${totalDays} days to ${target}`);
