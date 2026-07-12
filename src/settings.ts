import { App, PluginSettingTab, Setting } from "obsidian";
import type ContinuousJournalPlugin from "./main";

/** How skipped days are styled in the timeline. */
export type GapDisplay = "ghost" | "subtle" | "outlined";

export interface ContinuousJournalSettings {
    gapDisplay: GapDisplay;
    stickyTitles: boolean;
}

export const DEFAULT_SETTINGS: ContinuousJournalSettings = {
    gapDisplay: "ghost",
    stickyTitles: true,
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
    }
}
