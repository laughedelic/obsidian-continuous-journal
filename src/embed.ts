/**
 * Embedding real workspace editor leaves into arbitrary DOM containers.
 *
 * The detached-WorkspaceSplit technique is derived from Hover Editor
 * (https://github.com/nothingislost/obsidian-hover-editor, MIT), the same
 * approach Daily Notes Editor uses. Everything that touches non-public
 * Obsidian API lives in THIS module only, so API breakage stays localized.
 */
import { around } from "monkey-around";
import {
    App,
    MarkdownView,
    OpenViewState,
    Plugin,
    TFile,
    Workspace,
    WorkspaceItem,
    WorkspaceLeaf,
    WorkspaceSplit,
} from "obsidian";

/** Class on the slot element that hosts an embedded leaf. */
export const EMBED_CLASS = "cj-embed";

// Non-public API surface we rely on, collected in one place.
type ConstructableSplit = new (
    ws: Workspace,
    direction: "horizontal" | "vertical"
) => WorkspaceSplit;

interface SplitInternals {
    containerEl: HTMLElement;
    getRoot: () => unknown;
    getContainer: () => unknown;
}

interface LeafInternals {
    containerEl: HTMLElement;
    parentLeaf?: WorkspaceLeaf;
}

function internalsOf(leaf: WorkspaceLeaf): LeafInternals {
    return leaf as unknown as LeafInternals;
}

/** True for leaves living inside a Continuous Journal timeline section. */
export function isEmbeddedJournalLeaf(leaf: WorkspaceLeaf): boolean {
    const el = internalsOf(leaf).containerEl;
    return !!el && el.closest(`.${EMBED_CLASS}`) !== null;
}

/**
 * One embedded editor: a detached WorkspaceSplit grafted into a slot element,
 * holding a single markdown leaf in source mode.
 */
export class EmbeddedEditor {
    leaf: WorkspaceLeaf | null = null;
    /** The element whose height tracks the editor content. */
    containerEl: HTMLElement | null = null;
    private split: (WorkspaceSplit & SplitInternals) | null = null;

    constructor(
        private readonly app: App,
        private readonly hostLeaf: WorkspaceLeaf
    ) {}

    get markdownView(): MarkdownView | null {
        const view = this.leaf?.view;
        return view instanceof MarkdownView ? view : null;
    }

    async mount(slotEl: HTMLElement, file: TFile): Promise<void> {
        const ws = this.app.workspace;
        const split = new (WorkspaceSplit as unknown as ConstructableSplit)(
            ws,
            "vertical"
        ) as WorkspaceSplit & SplitInternals;
        // Root the detached split in the real workspace so commands, focus
        // handling and view lookups treat embedded leaves as first-class.
        const internals = split as SplitInternals;
        internals.getRoot = () => ws.rootSplit;
        internals.getContainer = () =>
            (ws.rootSplit as unknown as Partial<SplitInternals>).getContainer?.() ??
            ws.rootSplit;
        this.split = split;
        slotEl.appendChild(split.containerEl);

        const leaf = ws.createLeafInParent(split, 0);
        internalsOf(leaf).parentLeaf = this.hostLeaf;
        this.leaf = leaf;

        await leaf.openFile(file, {
            active: false,
            state: { mode: "source" },
        });
        // Obsidian 1.7+ defers loading views in background leaves — without
        // this the section stays a blank placeholder.
        if (leaf.isDeferred) await leaf.loadIfDeferred();

        // Lift the leaf's element out of the split shell (which stays hidden
        // in the slot) so the editor sizes to its content — the same move
        // Hover Editor makes when showing a popover.
        const leafEl = internalsOf(leaf).containerEl;
        slotEl.appendChild(leafEl);
        this.containerEl = leafEl;

        // Clicking into the editor must make its leaf active so commands and
        // keyboard shortcuts target it (routed to the host leaf by the
        // setActiveLeaf patch below).
        leafEl.addEventListener("mousedown", () => {
            if (this.leaf) ws.setActiveLeaf(this.leaf, { focus: false });
        });

        // Pinned leaves never navigate in place: links clicked inside an
        // embedded note open in a regular tab instead of hijacking the
        // timeline section.
        leaf.setPinned(true);
        // Let listeners (backlinks etc.) notice the new leaf.
        (
            ws as unknown as { onLayoutChange?: () => void }
        ).onLayoutChange?.();
    }

    unmount(): void {
        this.leaf?.detach();
        this.containerEl?.detach();
        this.split?.containerEl.detach();
        this.leaf = null;
        this.split = null;
        this.containerEl = null;
    }
}

/**
 * Workspace patches (via monkey-around, uninstalled automatically on plugin
 * unload) that make embedded leaves behave:
 *
 * - setActiveLeaf: activating an embedded leaf activates its host timeline
 *   leaf instead, while remembering the embedded MarkdownView as the active
 *   editor — so editor commands target the note under the cursor.
 * - getActiveViewOfType(MarkdownView): falls back to that remembered view
 *   when the timeline is focused.
 * - WorkspaceLeaf.getRoot: walk detached splits up to the real root.
 * - WorkspaceLeaf.setPinned: keep embedded leaves pinned.
 * - WorkspaceLeaf.openFile: don't flood the quick switcher's recent-files
 *   list every time the timeline hydrates a note while scrolling.
 */
export interface WorkspacePatchHooks {
    isHostView: (view: unknown) => boolean;
    /**
     * Two-way explorer sync: when a regular (non-embedded) leaf is about to
     * open a daily note, return a redirect action to run instead of the
     * open, or null to let the open proceed.
     */
    redirectOpen?: (
        file: TFile,
        leaf: WorkspaceLeaf
    ) => (() => void) | null;
}

export function installWorkspacePatches(
    plugin: Plugin,
    hooks: WorkspacePatchHooks
): void {
    const { isHostView } = hooks;
    plugin.register(
        around(Workspace.prototype, {
            setActiveLeaf: (next) => {
                // setActiveLeaf has a deprecated second overload; forward
                // whatever arguments the caller used.
                const forward = next as unknown as (
                    this: Workspace,
                    leaf: WorkspaceLeaf,
                    ...rest: unknown[]
                ) => void;
                return function (
                    this: Workspace,
                    leaf: WorkspaceLeaf,
                    ...rest: unknown[]
                ) {
                    const parent = internalsOf(leaf).parentLeaf;
                    if (parent) {
                        forward.call(this, parent, ...rest);
                        if (leaf.view instanceof MarkdownView) {
                            (
                                this as unknown as { activeEditor: unknown }
                            ).activeEditor = leaf.view;
                            (
                                parent.view as unknown as {
                                    editMode?: MarkdownView;
                                }
                            ).editMode = leaf.view;
                        }
                        return;
                    }
                    return forward.call(this, leaf, ...rest);
                } as never;
            },
            getActiveViewOfType: ((
                    next: (this: Workspace, type: unknown) => unknown
                ) =>
                function (this: Workspace, type: unknown) {
                    const result = next.call(this, type);
                    if (!result && type === MarkdownView) {
                        const view = (
                            this as unknown as {
                                activeLeaf?: { view?: unknown };
                            }
                        ).activeLeaf?.view;
                        if (isHostView(view)) {
                            return (
                                (view as { editMode?: MarkdownView })
                                    .editMode ?? null
                            );
                        }
                    }
                    return result;
                }) as never,
        })
    );

    plugin.register(
        around(WorkspaceLeaf.prototype, {
            getRoot(old) {
                return function (this: WorkspaceLeaf) {
                    const top = old.call(this);
                    const owner = top as unknown as {
                        getRoot?: () => WorkspaceItem;
                    };
                    return !top || owner.getRoot === this.getRoot
                        ? top
                        : owner.getRoot!.call(top);
                };
            },
            setPinned(old) {
                return function (this: WorkspaceLeaf, pinned: boolean) {
                    old.call(this, pinned);
                    if (isEmbeddedJournalLeaf(this) && !pinned) {
                        this.setPinned(true);
                    }
                };
            },
            openFile(old) {
                return function (
                    this: WorkspaceLeaf,
                    file: TFile,
                    openState?: OpenViewState
                ) {
                    if (!isEmbeddedJournalLeaf(this)) {
                        const redirect = hooks.redirectOpen?.(file, this);
                        if (redirect) {
                            redirect();
                            // A tab freshly created for this open is left
                            // empty by the cancellation — close it.
                            if (this.view?.getViewType() === "empty") {
                                this.detach();
                            }
                            return Promise.resolve();
                        }
                        return old.call(this, file, openState);
                    }
                    // Timeline hydration must be invisible to active-file
                    // consumers: suppress the quick switcher's recent-files
                    // record AND the workspace "file-open" event for this
                    // file (otherwise the file explorer highlight tracks
                    // notes as they preload below the viewport).
                    const unpatch = around(Workspace.prototype, {
                        recordMostRecentOpenedFile(oldRecord) {
                            return function (
                                this: Workspace,
                                recorded: TFile
                            ) {
                                if (recorded !== file) {
                                    return oldRecord.call(this, recorded);
                                }
                            };
                        },
                        trigger(oldTrigger) {
                            return function (
                                this: Workspace,
                                name: string,
                                ...data: unknown[]
                            ) {
                                if (name === "file-open" && data[0] === file) {
                                    return;
                                }
                                return oldTrigger.call(this, name, ...data);
                            };
                        },
                    });
                    const result = old.call(this, file, openState);
                    Promise.resolve(result).finally(() =>
                        window.setTimeout(unpatch, 100)
                    );
                    return result;
                };
            },
        })
    );
}
