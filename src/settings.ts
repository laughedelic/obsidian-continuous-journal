import { App, PluginSettingTab, Setting } from "obsidian";
import type ContinuousJournalPlugin from "./main";

/** How skipped days are styled in the timeline. */
export type GapDisplay = "ghost" | "subtle" | "outlined";

/** How many skipped days appear. */
export type GapVisibility = "all" | "condensed" | "none";

/** How the timeline cooperates with the file explorer. */
export type ExplorerSync = "off" | "highlight" | "two-way";

export interface ContinuousJournalSettings {
    gapDisplay: GapDisplay;
    showGaps: GapVisibility;
    explorerSync: ExplorerSync;
    stickyTitles: boolean;
    trimNotes: boolean;
    /** Max note height in px when trimming is on. */
    trimHeight: number;
}

export const DEFAULT_SETTINGS: ContinuousJournalSettings = {
    gapDisplay: "ghost",
    showGaps: "condensed",
    explorerSync: "highlight",
    stickyTitles: true,
    trimNotes: false,
    trimHeight: 600,
};

export class ContinuousJournalSettingTab extends PluginSettingTab {
    constructor(
        app: App,
        private readonly plugin: ContinuousJournalPlugin
    ) {
        super(app, plugin);
    }

    display(): void {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl)
            .setName("Skipped day style")
            .setDesc("How days without a note look. Click one to create it.")
            .addDropdown((dd) =>
                dd
                    .addOption("ghost", "Ghost titles (like normal days)")
                    .addOption("subtle", "Subtle rows (one line per day)")
                    .addOption("outlined", "Outlined placeholders")
                    .setValue(this.plugin.settings.gapDisplay)
                    .onChange(async (value) => {
                        this.plugin.settings.gapDisplay =
                            value as GapDisplay;
                        await this.plugin.saveSettings();
                        this.plugin.applySettingsToViews(true);
                    })
            );

        new Setting(containerEl)
            .setName("Show skipped days")
            .setDesc(
                "Condensed shows at most the first and last day of a long " +
                    "run of skipped days, with a clickable “…” for the rest. " +
                    "Today always shows a create row."
            )
            .addDropdown((dd) =>
                dd
                    .addOption("all", "All")
                    .addOption("condensed", "Condensed (long runs fold)")
                    .addOption("none", "None")
                    .setValue(this.plugin.settings.showGaps)
                    .onChange(async (value) => {
                        this.plugin.settings.showGaps =
                            value as GapVisibility;
                        await this.plugin.saveSettings();
                        this.plugin.applySettingsToViews(true);
                    })
            );

        new Setting(containerEl)
            .setName("File explorer sync")
            .setDesc(
                "Highlight: the explorer highlights the day you are reading. " +
                    "Two-way: additionally, opening a daily note anywhere " +
                    "scrolls the timeline to that day instead of opening a tab."
            )
            .addDropdown((dd) =>
                dd
                    .addOption("off", "Off")
                    .addOption("highlight", "Highlight follows scrolling")
                    .addOption("two-way", "Two-way")
                    .setValue(this.plugin.settings.explorerSync)
                    .onChange(async (value) => {
                        this.plugin.settings.explorerSync =
                            value as ExplorerSync;
                        await this.plugin.saveSettings();
                        this.plugin.applySettingsToViews(false);
                    })
            );

        new Setting(containerEl)
            .setName("Sticky note titles")
            .setDesc(
                "Keep the current day's title pinned to the top while " +
                    "scrolling through a long note."
            )
            .addToggle((toggle) =>
                toggle
                    .setValue(this.plugin.settings.stickyTitles)
                    .onChange(async (value) => {
                        this.plugin.settings.stickyTitles = value;
                        await this.plugin.saveSettings();
                        this.plugin.applySettingsToViews(false);
                    })
            );

        new Setting(containerEl)
            .setName("Trim long notes")
            .setDesc(
                "Cap how tall a note appears in the timeline; longer notes " +
                    "get a “show more” control."
            )
            .addToggle((toggle) =>
                toggle
                    .setValue(this.plugin.settings.trimNotes)
                    .onChange(async (value) => {
                        this.plugin.settings.trimNotes = value;
                        await this.plugin.saveSettings();
                        this.plugin.applySettingsToViews(false);
                    })
            );

        new Setting(containerEl)
            .setName("Trimmed note height")
            .setDesc("Maximum height in pixels (used when trimming is on).")
            .addSlider((slider) =>
                slider
                    .setLimits(200, 2000, 50)
                    .setDynamicTooltip()
                    .setValue(this.plugin.settings.trimHeight)
                    .onChange(async (value) => {
                        this.plugin.settings.trimHeight = value;
                        await this.plugin.saveSettings();
                        this.plugin.applySettingsToViews(false);
                    })
            );
    }
}
