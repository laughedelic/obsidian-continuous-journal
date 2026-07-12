import { Plugin, WorkspaceLeaf } from "obsidian";
import { installWorkspacePatches } from "./embed";
import {
    ContinuousJournalSettingTab,
    ContinuousJournalSettings,
    DEFAULT_SETTINGS,
} from "./settings";
import { ContinuousJournalView, VIEW_TYPE } from "./view";

export default class ContinuousJournalPlugin extends Plugin {
    settings: ContinuousJournalSettings = { ...DEFAULT_SETTINGS };

    async onload(): Promise<void> {
        await this.loadSettings();
        this.addSettingTab(new ContinuousJournalSettingTab(this.app, this));

        installWorkspacePatches(
            this,
            (view) => view instanceof ContinuousJournalView
        );

        this.registerView(
            VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new ContinuousJournalView(leaf, this)
        );

        this.addRibbonIcon("calendar-days", "Open journal timeline", () => {
            void this.activateView();
        });
        this.addCommand({
            id: "open-timeline",
            name: "Open journal timeline",
            callback: () => void this.activateView(),
        });
    }

    async loadSettings(): Promise<void> {
        const raw = ((await this.loadData()) ?? {}) as Record<string, unknown>;
        this.settings = { ...DEFAULT_SETTINGS };
        // Settings written by experimental builds may carry values that no
        // longer exist in the core — only adopt known ones.
        if (
            raw.gapDisplay === "ghost" ||
            raw.gapDisplay === "subtle" ||
            raw.gapDisplay === "outlined"
        ) {
            this.settings.gapDisplay = raw.gapDisplay;
        }
        if (typeof raw.stickyTitles === "boolean") {
            this.settings.stickyTitles = raw.stickyTitles;
        }
    }

    async saveSettings(): Promise<void> {
        await this.saveData(this.settings);
    }

    /** Push current settings into every open timeline view. */
    applySettingsToViews(layoutChanged: boolean): void {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
            const view = leaf.view;
            if (view instanceof ContinuousJournalView) {
                view.onSettingsChanged(layoutChanged);
            }
        }
    }

    async activateView(): Promise<void> {
        const existing = this.app.workspace.getLeavesOfType(VIEW_TYPE);
        if (existing.length > 0) {
            await this.app.workspace.revealLeaf(existing[0]);
            return;
        }
        const leaf = this.app.workspace.getLeaf(true);
        await leaf.setViewState({ type: VIEW_TYPE, active: true });
        await this.app.workspace.revealLeaf(leaf);
    }
}
