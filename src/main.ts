import { Plugin, WorkspaceLeaf } from "obsidian";
import { installWorkspacePatches } from "./embed";
import { ContinuousJournalView, VIEW_TYPE } from "./view";

export default class ContinuousJournalPlugin extends Plugin {
    async onload(): Promise<void> {
        installWorkspacePatches(
            this,
            (view) => view instanceof ContinuousJournalView
        );

        this.registerView(
            VIEW_TYPE,
            (leaf: WorkspaceLeaf) => new ContinuousJournalView(leaf)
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
