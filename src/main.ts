import { Plugin, WorkspaceLeaf } from "obsidian";
import { dateOfFile } from "./daily-notes";
import { installWorkspacePatches } from "./embed";
import {
    ContinuousJournalSettingTab,
    ContinuousJournalSettings,
    DEFAULT_SETTINGS,
} from "./settings";
import { ContinuousJournalView, VIEW_TYPE } from "./view";

export default class ContinuousJournalPlugin extends Plugin {
    settings: ContinuousJournalSettings = { ...DEFAULT_SETTINGS };
    /** Set while the timeline itself intentionally opens a note in a tab. */
    bypassOpenRedirect = false;

    async onload(): Promise<void> {
        await this.loadSettings();
        this.addSettingTab(new ContinuousJournalSettingTab(this.app, this));

        installWorkspacePatches(this, {
            isHostView: (view) => view instanceof ContinuousJournalView,
            redirectOpen: (file, leaf) => {
                if (this.settings.explorerSync !== "two-way") return null;
                if (this.bypassOpenRedirect) return null;
                const date = dateOfFile(file);
                if (!date) return null;
                const journalLeaf =
                    this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
                if (!journalLeaf || journalLeaf === leaf) return null;
                const view = journalLeaf.view;
                if (!(view instanceof ContinuousJournalView)) return null;
                return () => {
                    void this.app.workspace.revealLeaf(journalLeaf);
                    view.scrollToDate(date);
                };
            },
        });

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
        // Migrate pre-0.2 gap settings: "compact"/"hidden" styles became
        // the separate "show skipped days" setting.
        if (raw.gapDisplay === "compact") {
            raw.gapDisplay = "subtle";
            raw.showGaps ??= "condensed";
        } else if (raw.gapDisplay === "hidden") {
            raw.gapDisplay = "subtle";
            raw.showGaps ??= "none";
        }
        this.settings = { ...DEFAULT_SETTINGS, ...raw };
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
