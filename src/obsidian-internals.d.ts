// Ambient declarations for the few non-public Obsidian API members we touch.
// Runtime behavior lives in src/embed.ts; keep this file in sync with it.
import "obsidian";

declare module "obsidian" {
    interface Workspace {
        /** @internal recent-files bookkeeping used by the quick switcher */
        recordMostRecentOpenedFile(file: TFile): void;
    }
    interface Vault {
        /** @internal editor/appearance settings, e.g. "readableLineLength" */
        getConfig(key: string): unknown;
    }
}
