import { App, PluginSettingTab, Setting } from "obsidian";
import type ContinuousJournalPlugin from "./main";

/** How skipped days appear in the timeline. */
export type GapDisplay = "subtle" | "ghost" | "outlined" | "compact" | "hidden";

/** How the timeline cooperates with the file explorer. */
export type ExplorerSync = "off" | "highlight" | "two-way";

export interface ContinuousJournalSettings {
    gapDisplay: GapDisplay;
    explorerSync: ExplorerSync;
    stickyTitles: boolean;
    trimNotes: boolean;
    /** Max note height in px when trimming is on. */
    trimHeight: number;
}

export const DEFAULT_SETTINGS: ContinuousJournalSettings = {
    gapDisplay: "subtle",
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
            .setName("Skipped days")
            .setDesc(
                "How days without a note appear in the timeline. " +
                    "Today always shows a create row."
            )
            .addDropdown((dd) =>
                dd
                    .addOption("subtle", "Subtle rows (one line per day)")
                    .addOption("ghost", "Ghost titles (like normal days)")
                    .addOption("outlined", "Outlined placeholders")
                    .addOption("compact", "Compact (collapse runs of days)")
                    .addOption("hidden", "Hidden")
                    .setValue(this.plugin.settings.gapDisplay)
                    .onChange(async (value) => {
                        this.plugin.settings.gapDisplay =
                            value as GapDisplay;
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
