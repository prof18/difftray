import {
  createAgentOpenSelection,
  isAgentOpenAlreadyShown
} from "./agent-open-selection.js";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";
import { X } from "lucide-react";

import styles from "./App.module.css";
import {
  defaultAppSettings,
  defaultCompanionState,
  defaultProjectSettings,
  defaultWorkspaceLoadStatus,
  delayedCommentSaveIndicatorMs,
  delayedFileDiffLoaderMs
} from "./app-defaults.js";
import { buildCommands } from "./command-builders.js";
import {
  createDiffScrollKey,
  normalizeDiffScrollPosition,
  topDiffScrollPosition,
  type DiffScrollPosition
} from "./diff-scroll-state.js";
import { DiffSurface } from "./diff-surface.js";
import { DiffLoadingState, DiffToolbar, SinceReviewBar } from "./diff-toolbar.js";
import {
  renderedViewOverrideKey,
  renderedViewSourceForFile,
  resolveDiffViewMode,
  type DiffViewMode
} from "./rendered-view-state.js";
import {
  sinceReviewDiff,
  sinceReviewNotice,
  sinceReviewOffered,
  sinceReviewUsable,
  type SinceReviewView
} from "./since-review.js";
import { useReviewedBaseline } from "./use-reviewed-baseline.js";
import { FileCommentStack } from "./file-comments.js";
import { OutdatedComments } from "./outdated-comments.js";
import {
  CollapsedRail,
  FileFilterEmpty,
  FileFilterField,
  FileList,
  FileListHeader
} from "./file-list.js";
import {
  fileFilterForScope,
  fileFilterScope,
  filterFilesByQuery,
  filterFilesByReviewState,
  type FileFilterState,
  type ReviewFilter
} from "./file-list-filter.js";
import {
  DriftToast,
  EmptyState,
  SimpleToast,
  ToastStack,
  UpdateRestartBanner
} from "./app-status-views.js";
import {
  mergeProjectTabs,
  prepareProjectTabReorderUpdate,
  reconcileProjectTabOrderRollback,
  createProjectTabOrderSaveQueue
} from "./project-tabs.js";
import { ProjectTabBar } from "./project-tab-bar.js";
import { projectIdentityLabel } from "./project-identity.js";
import { LoadingProgress, TabLoadBanner } from "./workspace-loading.js";
import {
  applyLoadedFileDiffToWorkspace,
  carryLoadedDiffsForward,
  invalidateWorkspaceLoadRequest,
  isWorkspaceScopedCompletionCurrent,
  workspaceCompletionOutcome,
  isWorkspaceLoadRequestCurrent,
  isFileDiffLoaded,
  loadReplacementWorkspace,
  openReplacementWorkspaceCandidates,
  projectTabRemovalDisposition,
  reconcileProjectTabsAfterRemoval,
  shouldClearInvalidatedDisplayedWorkspace,
  shouldClearUnavailableDisplayedWorkspace,
  shouldCancelProjectsOpenedRequest,
  shouldIgnoreProjectClosedEvent,
  projectClosedLoadTitle,
  shouldDismissWorktreePickerForProjectRemoval,
  shouldReloadWorkspaceAfterProjectChange,
  shouldRefreshCachedWorkspaceAfterTabSwitch,
  shouldApplySilentWorkspaceRefresh,
  canApplyLoadedFileDiff,
  isFollowDestinationShown,
  shouldHoldProjectChangeForReplay,
  shouldReplayProjectChange
} from "./workspace-refresh.js";
import {
  followNoticeMessage,
  followNoticeToShow,
  isStoredNoticeFor,
  type StoredFollowNotice
} from "./follow-notice.js";
import type {
  WorkspaceLoadTarget,
  WorkspaceScopedCompletion
} from "./workspace-refresh.js";
import type { DiffSideFocus } from "./diffs-renderer.js";
import { filterCommands, type PaletteMode } from "./command-palette.js";
import { CommandPalette } from "./command-palette-view.js";
import {
  projectToShowWhileLoading,
  RepositoryPicker,
  type RepositoryPickerItem
} from "./repository-picker.js";
import { ReviewNotesPanel } from "./review-notes-panel.js";
import {
  commentCountsByPath,
  copyReportExpectation,
  copyReportToast,
  reportItemCount,
  reviewNoteScopeKey,
  sameCommentSavePending,
  sortReviewComments,
  sortReviewFileComments,
  updateCommentDraftSelection,
  type CommentSelection,
  type CommentSavePending,
  type ReviewCommentDraft
} from "./review-comments.js";
import {
  clampIndex,
  clampNumber,
  diffTargetLabel,
  diffSideFocusForFile,
  errorMessage,
  nextPendingPath,
  omitProjectReviewSummary,
  projectReviewSummary,
  reviewSummariesEqual,
  suggestedBaseRef,
  visiblePathOrFirst,
  type DiffMode,
  type ReviewDiffTargetMode
} from "./review-view-model.js";
import { SettingsPanel } from "./settings-panel.js";
import {
  loadStatusFromProgress,
  withPinnedLoadTitle,
  tabSwitchLoaderDelayMs,
  type WorkspaceLoadStatus
} from "./workspace-load-status.js";
import { editorSettingsError, updateAppSettingsInput } from "./editor-settings.js";
import { elapsedSince, logRendererPerformance } from "./renderer-performance.js";
import { gitWorktreeName, WorktreePicker } from "./worktree-picker.js";
import { WorktreeLabelDialog } from "./worktree-label-dialog.js";
import {
  currentWorktreeForLabel,
  ipcErrorMessage,
  loadLabelRefresh,
  withProjectLabel,
  type WorktreeLabelEditorState
} from "./worktree-label-editor.js";
import {
  addRepositorySearchRootThen,
  scanFolderForRepositories
} from "./repository-search-root-flow.js";
import { DroppedRepositoryPreview } from "./dropped-repository-preview.js";
import { createRepositoryDropZone } from "./repository-drop-zone.js";
import { requestDroppedRepositoryPreview } from "./dropped-repository-preview-request.js";
import {
  canRunApplicationCommand,
  invalidateWorktreePathCopyRequest,
  isLatestWorktreePathCopyRequest,
  isSelectedFileActionRequestCurrent,
  runApplicationCommandIfAllowed
} from "./application-command-state.js";

type LoadState = "idle" | "loading";
type ResolvedTheme = "dark" | "light";

type ReviewNavigationPerformance = {
  readonly diffLoadedLogged: boolean;
  readonly fromPath: string;
  readonly id: number;
  readonly renderReadyLogged: boolean;
  readonly startedAt: number;
  readonly toPath: string | undefined;
};

type WorkspaceCacheEntry = {
  readonly branchRefs: readonly string[];
  readonly recentCommits: readonly RecentCommitView[];
  readonly projectSettings: ProjectSettingsView;
  readonly workspace: ReviewWorkspaceView;
};

type ApplyWorkspaceOptions = {
  readonly appSettings?: AppSettingsView;
  readonly branchRefs?: readonly string[];
  readonly preserveSettingsOpen?: boolean;
  readonly recentCommits?: readonly RecentCommitView[];
  readonly projectSettings?: ProjectSettingsView;
};

// The Markdown parser loads only when a file is first shown rendered, so it stays
// out of the renderer's startup path.
const RenderedPane = lazy(() =>
  import("./rendered-pane.js").then((module) => ({ default: module.RenderedPane }))
);

export function App(): React.JSX.Element {
  const [appSettings, setAppSettings] = useState<AppSettingsView>(defaultAppSettings);
  const [renderedViewOverrides, setRenderedViewOverrides] = useState<
    ReadonlyMap<string, DiffViewMode>
  >(() => new Map());
  const [baseRefDraft, setBaseRefDraft] = useState("");
  const [branchRefs, setBranchRefs] = useState<readonly string[]>([]);
  const [commitRefDraft, setCommitRefDraft] = useState("");
  const [commentDraft, setCommentDraft] = useState<ReviewCommentDraft | undefined>();
  // Unsaved edits by comment id. Kept here because the rendered view unmounts the diff.
  const [commentEdits, setCommentEdits] = useState<ReadonlyMap<string, string>>(
    () => new Map()
  );
  const [commentSavePending, setCommentSavePending] = useState<
    CommentSavePending | undefined
  >();
  const [commentReportCopyPending, setCommentReportCopyPending] = useState(false);
  const [fileCommentDraft, setFileCommentDraft] = useState<
    | { readonly body: string; readonly diffHash: string; readonly path: string }
    | undefined
  >();
  const [fileCommentPending, setFileCommentPending] = useState(false);
  const [reviewNoteEditing, setReviewNoteEditing] = useState(false);
  const [reviewNotePending, setReviewNotePending] = useState(false);
  const [commentToast, setCommentToast] = useState<string | undefined>();
  // Follow notices already shown, by occurrence: optimistic updates and cached
  // tabs repeat an old workspace, which must not show its notice again.
  const shownFollowNoticesRef = useRef(new Set<string>());
  // A selection_followed event for the active project that a load, an overlay
  // or an agent open held back, replayed once the workspace is idle again.
  const pendingFollowReplayRef = useRef<
    { readonly projectId: string; readonly followed?: FollowedSelection } | undefined
  >(undefined);
  // The notice of a replayed or already shown follow, for a workspace that lands
  // on its commit after the main process stopped returning followedCommit.
  const [storedFollowNotice, setStoredFollowNotice] = useState<
    StoredFollowNotice | undefined
  >();
  // Re-renders when an agent open settles, so a held follow replay drains.
  const [, setAgentOpenSettledCount] = useState(0);
  const [companionPairing, setCompanionPairing] =
    useState<CompanionPairingStateView | null>(null);
  const [companionState, setCompanionState] =
    useState<CompanionStateView>(defaultCompanionState);
  const [diffMode, setDiffMode] = useState<DiffMode>("split");
  const [diffSideFocus, setDiffSideFocus] = useState<DiffSideFocus>("both");
  // The since-review cache key whose bounded parse failed; its switch hides.
  const [sinceFailedKey, setSinceFailedKey] = useState<string>();
  const [error, setError] = useState<string | undefined>();
  const [editorOptions, setEditorOptions] = useState<readonly EditorPresetView[]>([]);
  const [externalDropActive, setExternalDropActive] = useState(false);
  const [droppedRepositoryPreview, setDroppedRepositoryPreview] = useState<
    readonly DroppedRepositoryPreviewView[]
  >([]);
  const [fileListCollapsed, setFileListCollapsed] = useState(false);
  const [fileFilter, setFileFilter] = useState<FileFilterState>({
    query: "",
    review: "all",
    scope: ""
  });
  const [fileListWidth, setFileListWidth] = useState(340);
  const [hasBootstrapped, setHasBootstrapped] = useState(false);
  const [loadingDiffPath, setLoadingDiffPath] = useState<string | undefined>();
  const [recentCommits, setRecentCommits] = useState<readonly RecentCommitView[]>([]);
  const [visibleLoadingDiffPath, setVisibleLoadingDiffPath] = useState<
    string | undefined
  >();
  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [loadStatus, setLoadStatus] = useState<WorkspaceLoadStatus>(
    defaultWorkspaceLoadStatus
  );
  const [paletteMode, setPaletteMode] = useState<PaletteMode>("all");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [paletteSelected, setPaletteSelected] = useState(0);
  const [projectSettings, setProjectSettings] =
    useState<ProjectSettingsView>(defaultProjectSettings);
  const [recentProjects, setRecentProjects] = useState<readonly RecentProjectView[]>([]);
  const [knownProjects, setKnownProjects] = useState<readonly RecentProjectView[]>([]);
  const [repositoryCatalog, setRepositoryCatalog] = useState<
    readonly RepositoryCatalogView[]
  >([]);
  const [repositorySearchRoots, setRepositorySearchRoots] = useState<
    readonly RepositorySearchRootView[]
  >([]);
  const [repositorySearchRootSuggestions, setRepositorySearchRootSuggestions] = useState<
    readonly RepositorySearchRootSuggestionView[]
  >([]);
  const [repositoryPickerOpen, setRepositoryPickerOpen] = useState(false);
  // Set after "Scan a folder…": the picker then lists only that folder's results.
  const [repositoryPickerFolder, setRepositoryPickerFolder] = useState<string>();
  const [tabDragCancelKey, setTabDragCancelKey] = useState(0);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>("dark");
  const [selectedPath, setSelectedPath] = useState<string | undefined>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [tabSummaryLoadingProjectIds, setTabSummaryLoadingProjectIds] = useState<
    ReadonlySet<string>
  >(new Set());
  const [loadingProject, setLoadingProject] = useState<RecentProjectView | undefined>();
  const [pendingLoadingProjectId, setPendingLoadingProjectId] = useState<
    string | undefined
  >();
  const [toastDismissedFor, setToastDismissedFor] = useState<string | undefined>();
  const [updatePhase, setUpdatePhase] = useState<UpdatePhase>({ kind: "idle" });
  const [appVersion, setAppVersion] = useState<string | undefined>();
  const [workspace, setWorkspace] = useState<ReviewWorkspaceView | undefined>();
  const [worktreePickerProject, setWorktreePickerProject] = useState<
    RecentProjectView | undefined
  >();
  const [worktrees, setWorktrees] = useState<readonly RepositoryWorktreeView[]>([]);
  const [labelEditor, setLabelEditor] = useState<WorktreeLabelEditorState>();
  const labelEditorRequestRef = useRef(0);
  const labelRefreshRequestRef = useRef(0);
  const [activeProjectHasWorktreeSiblings, setActiveProjectHasWorktreeSiblings] =
    useState<boolean | undefined>();
  const diffSurfaceRef = useRef<HTMLDivElement>(null);
  const droppedRepositoryPreviewRequestRef = useRef(0);
  const diffScrollPositionsRef = useRef<Map<string, DiffScrollPosition>>(new Map());
  const activeProjectIdRef = useRef<string | undefined>(undefined);
  const appSettingsRef = useRef<AppSettingsView>(defaultAppSettings);
  const appSettingsSaveGenerationRef = useRef(0);
  const appSettingsSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const appSettingsWorkspaceReloadPendingRef = useRef(false);
  const companionToggleGenerationRef = useRef(0);
  const companionToggleQueueRef = useRef<Promise<void>>(Promise.resolve());
  const applicationCommandHandlerRef = useRef<(command: ApplicationCommand) => void>(
    () => undefined
  );
  const projectClosedHandlerRef = useRef<(event: ProjectClosedEvent) => void>(
    () => undefined
  );
  const projectsOpenedHandlerRef = useRef<(event: ProjectsOpenedEvent) => void>(
    () => undefined
  );
  const worktreeLabelsChangedHandlerRef = useRef<() => void>(() => undefined);
  const agentSelectionRef = useRef(
    createAgentOpenSelection(
      (ack) => {
        void window.difftray.acknowledgeAgentOpen(ack).catch(() => undefined);
      },
      () => {
        setAgentOpenSettledCount((count) => count + 1);
      }
    )
  );
  useEffect(() => {
    if (workspace)
      agentSelectionRef.current.committed(
        workspace.project.id,
        workspace.reviewTarget.id,
        workspaceLoadRequestRef.current
      );
  }, [workspace]);
  const projectsOpenedRequestRef = useRef(0);
  const projectsOpenedTargetRef = useRef<
    { readonly projectId: string; readonly requestId: number } | undefined
  >(undefined);
  const paletteInputRef = useRef<HTMLInputElement>(null);
  const fileFilterInputRef = useRef<HTMLInputElement>(null);
  const commentReportCopyPendingRef = useRef(false);
  const commentSavePendingRef = useRef<CommentSavePending | undefined>(undefined);
  const focusRefreshRunningRef = useRef(false);
  const lastFocusRefreshAtRef = useRef(0);
  const loadStateRef = useRef<LoadState>("idle");
  const openProjectInFinderRequestRef = useRef(0);
  const selectedFileActionRequestRef = useRef(0);
  const selectedFilePathRef = useRef<string | undefined>(undefined);
  const paletteOpenRef = useRef(false);
  const selectedPathRef = useRef<string | undefined>(undefined);
  const nextReviewNavigationPerformanceIdRef = useRef(0);
  const reviewNavigationPerformanceRef = useRef<ReviewNavigationPerformance | undefined>(
    undefined
  );
  const settingsOpenRef = useRef(false);
  const selectedPathByProjectRef = useRef<Map<string, string>>(new Map());
  const tabSummaryInvalidationRef = useRef<Map<string, number>>(new Map());
  const tabSummaryLoadQueueRef = useRef<Promise<void>>(Promise.resolve());
  const projectTabOrderSaveQueueRef = useRef(createProjectTabOrderSaveQueue());
  const recentProjectsRefreshRequestRef = useRef(0);
  const tabSummaryLoadsInFlightRef = useRef<Set<string>>(new Set());
  const tabSummaryLoadSkippedRef = useRef<Set<string>>(new Set());
  const visibleCommentSavePendingRef = useRef<CommentSavePending | undefined>(undefined);
  const [visibleCommentSavePending, setVisibleCommentSavePending] = useState<
    CommentSavePending | undefined
  >();
  const workspaceApplyVersionRef = useRef(0);
  const workspaceCacheRef = useRef<Map<string, WorkspaceCacheEntry>>(new Map());
  const invalidatedDisplayedWorkspaceRef = useRef<string | undefined>(undefined);
  const workspaceLoadRequestRef = useRef(0);
  const pinnedLoadTitleRef = useRef<
    { readonly requestId: number; readonly title: string } | undefined
  >(undefined);

  // A pin belongs to one load request; a newer load ignores it.
  function currentPinnedLoadTitle(): string | undefined {
    const pin = pinnedLoadTitleRef.current;
    return pin && isWorkspaceLoadRequestCurrent(pin.requestId, workspaceLoadRequestRef)
      ? pin.title
      : undefined;
  }
  const workspaceLoadTargetRef = useRef<
    (WorkspaceLoadTarget & { readonly requestId: number }) | undefined
  >(undefined);
  const workspaceRef = useRef<ReviewWorkspaceView | undefined>(undefined);
  const worktreeAvailabilityRequestRef = useRef(0);
  const worktreePathCopyRequestRef = useRef(0);
  const worktreePickerRequestRef = useRef(0);
  const worktreePickerTargetRef = useRef<
    { readonly projectId: string; readonly requestId: number } | undefined
  >(undefined);
  const repositoryPickerRequestRef = useRef(0);
  const settingsRequestRef = useRef(0);
  const settingsLoadingRequestRef = useRef<number | undefined>(undefined);
  const resizeStartRef = useRef<{
    readonly startWidth: number;
    readonly x: number;
  } | null>(null);

  function updateLoadState(nextState: LoadState): void {
    loadStateRef.current = nextState;
    setLoadState(nextState);
  }

  function trackWorkspaceLoadTarget(
    projectId: string | undefined,
    requestId: number,
    invalidatesOnAnyProjectRemoval = false
  ): void {
    agentSelectionRef.current.navigation(requestId);
    workspaceLoadTargetRef.current = {
      invalidatesOnAnyProjectRemoval,
      projectId,
      requestId
    };
  }

  function clearWorkspaceLoadTarget(requestId: number): void {
    if (workspaceLoadTargetRef.current?.requestId === requestId) {
      workspaceLoadTargetRef.current = undefined;
    }
  }

  function clearDisplayedWorkspace(): void {
    invalidatedDisplayedWorkspaceRef.current = undefined;
    workspaceRef.current = undefined;
    selectedPathRef.current = undefined;
    activeProjectIdRef.current = undefined;
    setWorkspace(undefined);
    setSelectedPath(undefined);
    setProjectSettings(defaultProjectSettings);
    setBranchRefs([]);
    setBaseRefDraft("");
    setDiffMode(appSettings.defaultDiffMode);
    setFileListWidth(defaultProjectSettings.fileListWidth);
    setFileListCollapsed(defaultProjectSettings.fileListCollapsed);
    setSettingsOpen(false);
    setPaletteOpen(false);
    setToastDismissedFor(undefined);
  }

  function clearInvalidatedDisplayedWorkspaceAfterLoadFailure(): void {
    if (
      shouldClearInvalidatedDisplayedWorkspace(
        invalidatedDisplayedWorkspaceRef.current,
        workspaceRef.current?.project.id
      )
    ) {
      clearDisplayedWorkspace();
    }
  }

  function clearUnavailableDisplayedWorkspaceAfterNull(
    targetProjectId: string | undefined
  ): void {
    clearPendingFollowReplay(targetProjectId);
    if (
      shouldClearUnavailableDisplayedWorkspace(
        targetProjectId,
        workspaceRef.current?.project.id
      )
    ) {
      clearDisplayedWorkspace();
      return;
    }

    clearInvalidatedDisplayedWorkspaceAfterLoadFailure();
  }

  const captureWorkspaceScopedCompletion = useCallback(
    (projectId: string): WorkspaceScopedCompletion => ({
      applyVersion: workspaceApplyVersionRef.current,
      projectId
    }),
    []
  );

  const canApplyWorkspaceScopedCompletion = useCallback(
    (request: WorkspaceScopedCompletion): boolean =>
      isWorkspaceScopedCompletionCurrent(request, {
        applyVersion: workspaceApplyVersionRef.current,
        projectId: workspaceRef.current?.project.id
      }),
    []
  );

  useLayoutEffect(() => {
    void bootstrapApp();
  }, []);

  useEffect(() => {
    appSettingsRef.current = appSettings;
    loadStateRef.current = loadState;
    paletteOpenRef.current = paletteOpen;
    selectedPathRef.current = selectedPath;
    settingsOpenRef.current = settingsOpen;
    workspaceRef.current = workspace;
  }, [appSettings, loadState, paletteOpen, selectedPath, settingsOpen, workspace]);

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");

    function applyTheme(): void {
      const nextTheme =
        appSettings.themeMode === "system"
          ? media.matches
            ? "dark"
            : "light"
          : appSettings.themeMode;

      document.documentElement.dataset.theme = nextTheme;
      setResolvedTheme(nextTheme);
    }

    applyTheme();
    media.addEventListener("change", applyTheme);

    return () => {
      media.removeEventListener("change", applyTheme);
    };
  }, [appSettings.themeMode]);

  useLayoutEffect(() => {
    if (paletteOpen) {
      setPaletteSelected(0);
      paletteInputRef.current?.focus();
    }
  }, [paletteOpen, paletteMode, paletteQuery]);

  useEffect(() => {
    if (workspace && selectedPath) {
      selectedPathByProjectRef.current.set(workspace.project.id, selectedPath);
    }
  }, [selectedPath, workspace]);

  useEffect(() => {
    let cancelled = false;

    void window.difftray
      .getCompanionState()
      .then((state) => {
        if (!cancelled) {
          setCompanionState(state);
          setCompanionPairing(state.activePairing);
        }
      })
      .catch((caughtError: unknown) => {
        console.error("Failed to read companion state", caughtError);
      });

    const unsubscribeCompanion = window.difftray.onCompanionStateChanged((state) => {
      setCompanionState(state);
      setCompanionPairing(state.activePairing);
    });

    return () => {
      cancelled = true;
      unsubscribeCompanion();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    void window.difftray
      .getUpdatePhase()
      .then((phase) => {
        if (!cancelled) {
          setUpdatePhase(phase);
        }
      })
      .catch((caughtError: unknown) => {
        console.error("Failed to read update phase", caughtError);
      });

    const unsubscribe = window.difftray.onUpdatePhase((phase) => {
      setUpdatePhase(phase);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    window.difftray
      .appVersion()
      .then((version) => {
        if (!cancelled) {
          setAppVersion(version);
        }
      })
      .catch((caughtError: unknown) => {
        console.error("Failed to read app version", caughtError);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const notice = followNoticeToShow(
      workspace,
      storedFollowNotice,
      shownFollowNoticesRef.current
    );

    if (storedFollowNotice && isStoredNoticeFor(workspace, storedFollowNotice)) {
      setStoredFollowNotice(undefined);
    }

    if (!notice) {
      return;
    }

    shownFollowNoticesRef.current.add(notice.occurrenceId);
    setCommentToast(followNoticeMessage(notice));
  }, [storedFollowNotice, workspace]);

  useEffect(() => {
    if (!commentToast) {
      return;
    }

    const timeoutId = window.setTimeout(() => {
      setCommentToast(undefined);
    }, 2_400);

    return () => {
      window.clearTimeout(timeoutId);
    };
  }, [commentToast]);

  useEffect(() => {
    if (!hasBootstrapped || loadState === "loading") {
      return;
    }

    for (const project of recentProjects) {
      if (
        project.id === workspace?.project.id ||
        project.reviewSummary ||
        tabSummaryLoadsInFlightRef.current.has(project.id) ||
        tabSummaryLoadSkippedRef.current.has(project.id)
      ) {
        continue;
      }

      queueProjectReviewSummary(project.id);
    }
  }, [hasBootstrapped, loadState, recentProjects, workspace?.project.id]);

  useEffect(() => {
    const dropZone = createRepositoryDropZone({
      onFoldersDropped: (files) => {
        const requestId = ++droppedRepositoryPreviewRequestRef.current;
        requestDroppedRepositoryPreview(files, {
          clearPreview: () => setDroppedRepositoryPreview([]),
          isCurrent: () => requestId === droppedRepositoryPreviewRequestRef.current,
          onCandidates: (candidates) => {
            closeTransientOverlays();
            setDroppedRepositoryPreview(candidates);
          },
          onEmpty: () =>
            setError("No Git repositories were found in the dropped folders."),
          onError: (caughtError) => setError(errorMessage(caughtError)),
          previewDroppedRepositories: window.difftray.previewDroppedRepositories
        });
      },
      setActive: setExternalDropActive
    });

    window.addEventListener("dragenter", dropZone.onDragEnter);
    window.addEventListener("dragover", dropZone.onDragOver);
    window.addEventListener("dragleave", dropZone.onDragLeave);
    window.addEventListener("drop", dropZone.onDrop);
    window.addEventListener("dragend", dropZone.cancel);
    window.addEventListener("blur", dropZone.cancel);
    window.addEventListener("keydown", dropZone.onKeyDown);
    // Native drags suppress mouse events. When they resume, any remaining
    // overlay belongs to a drag that ended without delivering its final event.
    window.addEventListener("mousemove", dropZone.cancel);

    return () => {
      window.removeEventListener("dragenter", dropZone.onDragEnter);
      window.removeEventListener("dragover", dropZone.onDragOver);
      window.removeEventListener("dragleave", dropZone.onDragLeave);
      window.removeEventListener("drop", dropZone.onDrop);
      window.removeEventListener("dragend", dropZone.cancel);
      window.removeEventListener("blur", dropZone.cancel);
      window.removeEventListener("keydown", dropZone.onKeyDown);
      window.removeEventListener("mousemove", dropZone.cancel);
    };
  }, []);

  useEffect(
    () =>
      window.difftray.onRepositoryScanProgress((progress) => {
        setRepositorySearchRoots((current) =>
          current.map((root) =>
            root.id === progress.rootId
              ? {
                  ...root,
                  scannedDirectories: progress.scannedDirectories,
                  scanning: progress.status === "scanning",
                  skippedDirectories: progress.skippedDirectories
                }
              : root
          )
        );
        if (progress.status === "complete" || progress.status === "cancelled") {
          void Promise.all([
            window.difftray.listRepositorySearchRoots(),
            window.difftray.listRepositoryCatalog()
          ])
            .then(([roots, catalog]) => {
              setRepositorySearchRoots(roots);
              setRepositoryCatalog(catalog);
            })
            .catch((caughtError: unknown) => setError(errorMessage(caughtError)));
        } else if (progress.status === "failed") {
          void window.difftray
            .listRepositorySearchRoots()
            .then(setRepositorySearchRoots)
            .catch((caughtError: unknown) => setError(errorMessage(caughtError)));
        }
      }),
    []
  );

  useEffect(() => {
    const stopQuickOpen = window.difftray.onRepositoryQuickOpenRequested(() => {
      runApplicationCommandIfAllowed(
        loadStateRef.current,
        () => {
          void openRepositoryPicker();
        },
        settingsOpenRef.current
      );
    });
    const stopScan = window.difftray.onRepositoryScanFolderRequested(() => {
      runApplicationCommandIfAllowed(
        loadStateRef.current,
        () => {
          void scanFolderForRepositories({
            addRepositorySearchRoot: window.difftray.addRepositorySearchRoot,
            onError: (caughtError) => setError(errorMessage(caughtError)),
            openRepositoryPicker: (folderPath) => void openRepositoryPicker(folderPath)
          });
        },
        settingsOpenRef.current
      );
    });
    return () => {
      stopQuickOpen();
      stopScan();
    };
  }, []);

  useEffect(() => {
    const stopProjectClosed = window.difftray.onProjectClosed((event) => {
      projectClosedHandlerRef.current(event);
    });
    const stopProjectsOpened = window.difftray.onProjectsOpened((event) => {
      projectsOpenedHandlerRef.current(event);
    });
    const stopAgentCancelled = window.difftray.onAgentOpenCancelled((requestId) => {
      if (agentSelectionRef.current.cancel(requestId))
        invalidateWorkspaceLoadRequest(workspaceLoadRequestRef);
    });
    void window.difftray.agentRendererReady().catch(() => undefined);
    const stopWorktreeLabelsChanged = window.difftray.onWorktreeLabelsChanged(() => {
      worktreeLabelsChangedHandlerRef.current();
    });
    const stopWorktreeChangeCount = window.difftray.onWorktreeChangeCount(
      ({ changeCount, worktreePath }) => {
        setWorktrees((current) =>
          current.map((worktree) =>
            worktree.displayPath === worktreePath
              ? { ...worktree, changeCount }
              : worktree
          )
        );
      }
    );

    return () => {
      stopProjectClosed();
      stopProjectsOpened();
      stopAgentCancelled();
      stopWorktreeLabelsChanged();
      stopWorktreeChangeCount();
    };
  }, []);

  useEffect(
    () =>
      window.difftray.onApplicationCommand((command) => {
        applicationCommandHandlerRef.current(command);
      }),
    []
  );

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.defaultPrevented || loadState === "loading") {
        return;
      }

      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      const target = event.target;
      const isTextInput =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        (target instanceof HTMLElement && target.isContentEditable);
      const isInteractiveControl = isGlobalShortcutTarget(target);

      if (settingsOpen) {
        if (key === "Escape") {
          event.preventDefault();
          closeSettings();
        }

        return;
      }

      if (event.metaKey && key === "k") {
        event.preventDefault();
        openPalette("all");
        return;
      }

      if (event.metaKey && key === "p") {
        event.preventDefault();
        openPalette("files");
        return;
      }

      if (event.metaKey && key === "f") {
        event.preventDefault();
        focusFileFilter();
        return;
      }

      if (event.metaKey && key === "o") {
        event.preventDefault();
        void openRepositoryPicker();
        return;
      }

      if (event.metaKey && event.key === "1") {
        event.preventDefault();
        toggleFileListCollapsed();
        return;
      }

      if (paletteOpen) {
        if (key === "Escape") {
          event.preventDefault();
          closePalette();
          return;
        }

        if (event.key === "ArrowDown") {
          event.preventDefault();
          setPaletteSelected((index) => clampIndex(index + 1, filteredCommands.length));
          return;
        }

        if (event.key === "ArrowUp") {
          event.preventDefault();
          setPaletteSelected((index) => clampIndex(index - 1, filteredCommands.length));
          return;
        }

        if (event.key === "Enter") {
          event.preventDefault();
          const activeCommands = filterCommands(
            commands,
            paletteMode,
            paletteInputRef.current?.value ?? paletteQuery
          );
          activeCommands[clampIndex(paletteSelected, activeCommands.length)]?.run();
          closePalette();
          return;
        }
      }

      if (isTextInput) {
        if (key === "Escape" && target instanceof HTMLElement) {
          event.preventDefault();
          target.blur();
        }

        return;
      }

      // Single-key review shortcuts should never hijack focused buttons,
      // menu items, or other controls. Meta shortcuts above intentionally
      // remain available from those controls.
      if (isInteractiveControl && key !== "Escape") {
        return;
      }

      switch (key) {
        case "ArrowDown":
        case "j":
          event.preventDefault();
          selectRelativeFile(1);
          break;
        case "ArrowUp":
        case "k":
          event.preventDefault();
          selectRelativeFile(-1);
          break;
        case "r":
          event.preventDefault();
          void toggleSelectedReviewed();
          break;
        case "Escape":
          event.preventDefault();
          setToastDismissedFor(toastKey);
          break;
      }
    }

    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  });

  const visibleFiles = useMemo(() => {
    return workspace ? workspace.files.filter((file) => file.visible) : [];
  }, [workspace]);

  const currentFileFilterScope = workspace
    ? fileFilterScope(workspace.project.id, workspace.reviewTarget)
    : "";
  // Switching project or review target drops the filter for good.
  const scopedFileFilter = fileFilterForScope(fileFilter, currentFileFilterScope);

  if (scopedFileFilter !== fileFilter) {
    setFileFilter(scopedFileFilter);
  }

  const fileFilterQuery = scopedFileFilter.query;
  const fileReviewFilter = scopedFileFilter.review;
  const fileFilterActive =
    fileFilterQuery.trim().length > 0 || fileReviewFilter !== "all";
  const listedFiles = useMemo(
    () =>
      filterFilesByReviewState(
        filterFilesByQuery(visibleFiles, fileFilterQuery),
        fileReviewFilter
      ),
    [fileFilterQuery, fileReviewFilter, visibleFiles]
  );
  // The collapsed rail shows every file, so navigation does too while it is shown.
  const navigationFiles = fileListCollapsed ? visibleFiles : listedFiles;
  const navigationFilterQuery = fileListCollapsed ? "" : fileFilterQuery;
  const navigationReviewFilter = fileListCollapsed ? "all" : fileReviewFilter;

  const selectedFile =
    visibleFiles.find((file) => file.path === selectedPath) ?? visibleFiles[0];
  const selectedRenderedSource = useMemo(
    () => renderedViewSourceForFile(selectedFile),
    [selectedFile]
  );
  const selectedRenderedKey =
    workspace && selectedFile
      ? renderedViewOverrideKey(workspace.project.id, selectedFile.path)
      : undefined;
  const selectedViewMode = resolveDiffViewMode({
    available: selectedRenderedSource !== null,
    override: selectedRenderedKey
      ? renderedViewOverrides.get(selectedRenderedKey)
      : undefined,
    renderMatchingFiles: appSettings.renderMatchingFiles
  });
  // The rendered view shows the finished document, so it has no since-review diff.
  const sinceOffered =
    selectedViewMode !== "rendered" &&
    selectedFile !== undefined &&
    sinceReviewOffered(selectedFile);
  const reviewedBaseline = useReviewedBaseline({
    diffHash: selectedFile?.diffHash ?? "",
    enabled: sinceOffered && appSettings.showSinceReview && workspace !== undefined,
    expectedReviewTargetId: workspace?.reviewTarget.id ?? "",
    path: selectedFile?.path ?? "",
    ...(selectedFile?.previousPath ? { previousPath: selectedFile.previousPath } : {}),
    projectId: workspace?.project.id ?? ""
  });
  // Hidden when the read gave null, nothing changed (P10) or the parse failed (P11).
  const sinceHidden =
    reviewedBaseline === null ||
    (reviewedBaseline !== undefined &&
      selectedFile !== undefined &&
      (!sinceReviewUsable(selectedFile, reviewedBaseline) ||
        sinceFailedKey === sinceReviewDiff(selectedFile, reviewedBaseline).diffHash));
  const sinceReviewView: SinceReviewView | undefined =
    sinceOffered && !sinceHidden
      ? appSettings.showSinceReview
        ? "since"
        : "full"
      : undefined;
  const sinceLoading = sinceReviewView === "since" && reviewedBaseline === undefined;
  const sinceDiff =
    sinceReviewView === "since" && reviewedBaseline && selectedFile
      ? sinceReviewDiff(selectedFile, reviewedBaseline)
      : undefined;
  const sinceNotice =
    sinceDiff && reviewedBaseline ? sinceReviewNotice(reviewedBaseline) : undefined;

  useLayoutEffect(() => {
    selectedFilePathRef.current = selectedFile?.path;
    selectedFileActionRequestRef.current += 1;
  }, [selectedFile?.path]);

  useEffect(() => {
    void window.difftray
      .setSelectedFileAvailable(
        selectedFile !== undefined && selectedFile.status !== "deleted"
      )
      .catch((caughtError: unknown) => {
        console.error("Failed to update selected file menu state", caughtError);
      });
  }, [selectedFile]);

  const selectedDiffSideFocus = selectedFile
    ? diffSideFocusForFile(selectedFile, diffMode, diffSideFocus)
    : diffSideFocus;
  const loadSelectedFileImage = useMemo(() => {
    const projectId = workspace?.project.id;
    const path = selectedFile?.path;
    const diffHash = selectedFile?.diffHash;
    const previousPath = selectedFile?.previousPath;

    if (!projectId || !path || !diffHash) {
      return undefined;
    }

    return (side: FileImageSide): Promise<FileImageView | null> =>
      window.difftray.loadFileImage({
        diffHash,
        path,
        ...(previousPath ? { previousPath } : {}),
        projectId,
        side,
        status: selectedFile.status
      });
  }, [
    selectedFile?.diffHash,
    selectedFile?.path,
    selectedFile?.previousPath,
    selectedFile?.status,
    workspace?.project.id
  ]);

  useEffect(() => {
    setCommentDraft((draft) =>
      draft?.path === selectedFile?.path && draft?.diffHash === selectedFile?.diffHash
        ? draft
        : undefined
    );
    setFileCommentDraft((draft) =>
      draft?.path === selectedFile?.path && draft?.diffHash === selectedFile?.diffHash
        ? draft
        : undefined
    );
  }, [selectedFile]);

  const reviewNoteScope = workspace
    ? reviewNoteScopeKey(workspace.project.id, workspace.reviewTarget)
    : undefined;

  useEffect(() => {
    setReviewNoteEditing(false);
  }, [reviewNoteScope]);

  useEffect(() => {
    const action = reviewNavigationPerformanceRef.current;

    if (
      !action ||
      action.diffLoadedLogged ||
      !selectedFile?.diffLoaded ||
      selectedFile.path !== action.toPath
    ) {
      return;
    }

    logRendererPerformance("review.mark.next_diff_loaded", {
      actionId: action.id,
      elapsedMs: elapsedSince(action.startedAt),
      fromPath: action.fromPath,
      toPath: action.toPath
    });
    reviewNavigationPerformanceRef.current = {
      ...action,
      diffLoadedLogged: true
    };
  }, [selectedFile]);

  const selectedDiffScrollKey =
    workspace && selectedFile
      ? createDiffScrollKey({
          diffHash: selectedFile.diffHash,
          filePath: selectedFile.path,
          projectId: workspace.project.id,
          reviewTargetId: workspace.reviewTarget.id
        })
      : undefined;
  useEffect(() => {
    setCommentEdits(new Map());
  }, [selectedDiffScrollKey]);
  const updateCommentEdit = (commentId: string, body: string | undefined): void => {
    setCommentEdits((current) => {
      const next = new Map(current);
      if (body === undefined) next.delete(commentId);
      else next.set(commentId, body);
      return next;
    });
  };
  const toggleSelectedViewMode = (): void => {
    if (!selectedRenderedKey || selectedRenderedSource === null) return;
    const next = selectedViewMode === "rendered" ? "diff" : "rendered";
    setRenderedViewOverrides((current) =>
      new Map(current).set(selectedRenderedKey, next)
    );
  };
  const selectedComments = useMemo(
    () =>
      workspace && selectedFile
        ? workspace.comments.filter(
            (comment) =>
              comment.path === selectedFile.path &&
              comment.diffHash === selectedFile.diffHash
          )
        : [],
    [selectedFile, workspace]
  );
  const selectedFileComments = useMemo(
    () =>
      workspace && selectedFile
        ? (workspace.fileComments ?? []).filter(
            (comment) =>
              comment.path === selectedFile.path &&
              comment.diffHash === selectedFile.diffHash
          )
        : [],
    [selectedFile, workspace]
  );
  // Outdated comments show in their own group, never at their old lines.
  const anchoredSelectedComments = useMemo(
    () => selectedComments.filter((comment) => !comment.outdated),
    [selectedComments]
  );
  const outdatedSelectedComments = useMemo(
    () => selectedComments.filter((comment) => comment.outdated),
    [selectedComments]
  );
  const anchoredSelectedFileComments = useMemo(
    () => selectedFileComments.filter((comment) => !comment.outdated),
    [selectedFileComments]
  );
  const outdatedSelectedFileComments = useMemo(
    () => selectedFileComments.filter((comment) => comment.outdated),
    [selectedFileComments]
  );
  const commentCountByPath = useMemo(
    () => commentCountsByPath(workspace?.comments ?? [], workspace?.fileComments ?? []),
    [workspace?.comments, workspace?.fileComments]
  );
  const attentionFiles = visibleFiles.filter((file) => file.invalidated);
  const toastKey =
    workspace && attentionFiles.length > 0
      ? `${workspace.project.id}:${attentionFiles.map((file) => file.diffHash).join("|")}`
      : undefined;
  const showDriftToast =
    appSettings.notifyOnDrift && Boolean(toastKey) && toastDismissedFor !== toastKey;
  const activeProject = loadingProject ?? workspace?.project;
  useLayoutEffect(() => {
    activeProjectIdRef.current = activeProject?.id;
    openProjectInFinderRequestRef.current += 1;
    selectedFileActionRequestRef.current += 1;
  }, [activeProject?.id]);

  useEffect(() => {
    const projectId = activeProject?.id;
    const requestId = ++worktreeAvailabilityRequestRef.current;
    let cancelled = false;

    setActiveProjectHasWorktreeSiblings(undefined);

    if (!projectId) {
      setWorktrees([]);
      return () => {
        cancelled = true;
      };
    }

    void window.difftray
      .listProjectWorktrees(projectId)
      .then((nextWorktrees) => {
        if (
          cancelled ||
          requestId !== worktreeAvailabilityRequestRef.current ||
          activeProjectIdRef.current !== projectId
        ) {
          return;
        }

        setWorktrees(nextWorktrees);
        setActiveProjectHasWorktreeSiblings(nextWorktrees.length > 1);
      })
      .catch(() => {
        if (
          !cancelled &&
          requestId === worktreeAvailabilityRequestRef.current &&
          activeProjectIdRef.current === projectId
        ) {
          setActiveProjectHasWorktreeSiblings(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeProject?.id]);

  const activeReviewSummary = loadingProject
    ? loadingProject.reviewSummary
    : workspace
      ? {
          attentionCount: attentionFiles.length,
          progress: workspace.progress
        }
      : undefined;
  const isPendingProjectSwitch =
    loadState === "loading" &&
    pendingLoadingProjectId !== undefined &&
    loadingProject === undefined;
  const showActiveWorkspaceLoading = loadState === "loading" && !isPendingProjectSwitch;

  const rememberDiffScrollPosition = useCallback(
    (scrollKey: string, position: DiffScrollPosition) => {
      diffScrollPositionsRef.current.set(
        scrollKey,
        normalizeDiffScrollPosition(position)
      );
    },
    []
  );
  const rememberCurrentDiffScrollPosition = useCallback(() => {
    if (!selectedDiffScrollKey || !diffSurfaceRef.current) {
      return;
    }

    rememberDiffScrollPosition(selectedDiffScrollKey, {
      left: diffSurfaceRef.current.scrollLeft,
      top: diffSurfaceRef.current.scrollTop
    });
  }, [rememberDiffScrollPosition, selectedDiffScrollKey]);
  const selectPath = useCallback(
    (path: string | undefined) => {
      rememberCurrentDiffScrollPosition();
      selectedPathRef.current = path;
      setSelectedPath(path);
    },
    [rememberCurrentDiffScrollPosition]
  );

  const handleDiffRenderModelReady = useCallback((filePath: string, parseMs: number) => {
    const action = reviewNavigationPerformanceRef.current;

    if (!action || action.renderReadyLogged || filePath !== action.toPath) {
      return;
    }

    logRendererPerformance("review.mark.next_diff_render_ready", {
      actionId: action.id,
      elapsedMs: elapsedSince(action.startedAt),
      fromPath: action.fromPath,
      parseMs,
      toPath: action.toPath
    });
    reviewNavigationPerformanceRef.current = {
      ...action,
      renderReadyLogged: true
    };
  }, []);

  const loadFileDiffIntoWorkspace = useCallback(
    async ({
      filePath,
      projectId,
      reviewTargetId,
      showDelayedLoader
    }: {
      readonly filePath: string;
      readonly projectId: string;
      readonly reviewTargetId: string;
      readonly showDelayedLoader: boolean;
    }): Promise<ReviewWorkspaceView | undefined> => {
      if (isFileDiffLoaded(workspaceRef.current, filePath)) {
        return workspaceRef.current;
      }

      const completion = captureWorkspaceScopedCompletion(projectId);
      let loaderTimerId: number | undefined;

      if (showDelayedLoader) {
        loaderTimerId = window.setTimeout(() => {
          if (canApplyWorkspaceScopedCompletion(completion)) {
            setVisibleLoadingDiffPath(filePath);
          }
        }, delayedFileDiffLoaderMs);
      }

      setLoadingDiffPath(filePath);

      try {
        const loadedDiff = await window.difftray.loadFileDiff({
          expectedReviewTargetId: reviewTargetId,
          path: filePath,
          projectId
        });

        if (!loadedDiff) {
          return workspaceRef.current;
        }

        const currentWorkspace = workspaceRef.current;

        if (
          !canApplyWorkspaceScopedCompletion(completion) ||
          !canApplyLoadedFileDiff(currentWorkspace, { projectId, reviewTargetId })
        ) {
          return currentWorkspace;
        }

        const nextWorkspace = applyLoadedFileDiffToWorkspace(
          currentWorkspace,
          loadedDiff
        );

        workspaceRef.current = nextWorkspace;
        setWorkspace(nextWorkspace);
        workspaceCacheRef.current.set(projectId, {
          branchRefs,
          recentCommits,
          projectSettings,
          workspace: nextWorkspace
        });

        return nextWorkspace;
      } catch (caughtError) {
        if (canApplyWorkspaceScopedCompletion(completion)) {
          throw caughtError;
        }

        return workspaceRef.current;
      } finally {
        if (loaderTimerId !== undefined) {
          window.clearTimeout(loaderTimerId);
        }

        if (canApplyWorkspaceScopedCompletion(completion)) {
          setLoadingDiffPath((currentPath) =>
            currentPath === filePath ? undefined : currentPath
          );
          setVisibleLoadingDiffPath((currentPath) =>
            currentPath === filePath ? undefined : currentPath
          );
        }
      }
    },
    [
      branchRefs,
      canApplyWorkspaceScopedCompletion,
      captureWorkspaceScopedCompletion,
      projectSettings,
      recentCommits
    ]
  );

  useEffect(() => {
    if (!workspace || !selectedFile || selectedFile.diffLoaded) {
      return;
    }

    const projectId = workspace.project.id;
    const reviewTargetId = workspace.reviewTarget.id;
    const filePath = selectedFile.path;
    let cancelled = false;

    void loadFileDiffIntoWorkspace({
      filePath,
      projectId,
      reviewTargetId,
      showDelayedLoader: true
    }).catch((caughtError: unknown) => {
      if (!cancelled) {
        setError(errorMessage(caughtError));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [loadFileDiffIntoWorkspace, selectedFile, workspace]);

  useEffect(() => {
    function handleWindowFocus(): void {
      if (
        !workspace ||
        loadState === "loading" ||
        settingsOpen ||
        paletteOpen ||
        repositoryPickerOpen ||
        focusRefreshRunningRef.current
      ) {
        return;
      }

      const now = Date.now();

      if (now - lastFocusRefreshAtRef.current < 750) {
        return;
      }

      lastFocusRefreshAtRef.current = now;
      focusRefreshRunningRef.current = true;

      void refreshWorkspaceSilently(workspace.project.id).finally(() => {
        focusRefreshRunningRef.current = false;
      });
    }

    window.addEventListener("focus", handleWindowFocus);

    return () => {
      window.removeEventListener("focus", handleWindowFocus);
    };
  });

  useEffect(() => {
    return window.difftray.onProjectChanged((event) => {
      void handleProjectChanged(event);
    });
  }, [
    droppedRepositoryPreview,
    externalDropActive,
    loadState,
    paletteOpen,
    repositoryPickerOpen,
    selectedFile,
    settingsOpen,
    worktreePickerProject,
    workspace
  ]);

  // Replays a selection follow that arrived during a load or while an overlay
  // was open, once the workspace is idle again.
  useEffect(() => {
    const pending = pendingFollowReplayRef.current;

    if (!pending) {
      return;
    }

    const pendingProjectId = pending.projectId;

    if (
      pending.followed &&
      isFollowDestinationShown(workspace, pendingProjectId, pending.followed.toSha)
    ) {
      pendingFollowReplayRef.current = undefined;
      setStoredFollowNotice({ projectId: pendingProjectId, notice: pending.followed });
      return;
    }

    if (
      !shouldReplayProjectChange(
        projectChangeRefreshState(pendingProjectId),
        true,
        agentSelectionRef.current.isPending()
      )
    ) {
      return;
    }

    pendingFollowReplayRef.current = undefined;
    if (pending.followed)
      setStoredFollowNotice({ projectId: pendingProjectId, notice: pending.followed });
    void runWorkspaceLoad(
      () => window.difftray.loadProject(pendingProjectId),
      selectedFile?.path,
      {
        detail: "The selected commit was rewritten",
        title: "Refreshing repository"
      },
      undefined,
      0,
      pendingProjectId
    );
  });

  useEffect(() => {
    return window.difftray.onProjectLoadProgress((progress) => {
      setLoadStatus(loadStatusFromProgress(progress, currentPinnedLoadTitle()));
    });
  }, []);

  const commands = useMemo(
    () =>
      buildCommands({
        activeFile: selectedFile,
        closePalette,
        diffMode,
        files: visibleFiles,
        forgetRepository: () => {
          void forgetRepository(workspace?.project);
        },
        loadProject,
        openFileInEditor: (path) => {
          void openFileInEditor(path);
        },
        toggleReview: () => {
          void toggleSelectedReviewed();
        },
        openProject: () => {
          void openRepositoryPicker();
        },
        openSettings: () => {
          void openSettings();
        },
        projects: recentProjects,
        refresh: () => {
          void refreshWorkspace();
        },
        scanRepositoryFolder: () => {
          closePalette();
          void scanFolderForRepositories({
            addRepositorySearchRoot: window.difftray.addRepositorySearchRoot,
            onError: (caughtError) => setError(errorMessage(caughtError)),
            openRepositoryPicker: (folderPath) => void openRepositoryPicker(folderPath)
          });
        },
        selectFile: selectPath,
        setDiffMode: setAndPersistDiffMode,
        showFileInFinder: (path) => {
          void showFileInFinder(path);
        },
        toggleFileList: toggleFileListCollapsed,
        workspace
      }),
    [
      appSettings,
      diffMode,
      recentProjects,
      selectPath,
      selectedFile,
      visibleFiles,
      workspace
    ]
  );

  const filteredCommands = useMemo(() => {
    return filterCommands(commands, paletteMode, paletteQuery);
  }, [commands, paletteMode, paletteQuery]);

  async function bootstrapApp(): Promise<void> {
    const requestId = invalidateWorkspaceLoadRequest(workspaceLoadRequestRef);
    trackWorkspaceLoadTarget(undefined, requestId, true);

    setError(undefined);
    updateLoadState("loading");
    setLoadStatus(defaultWorkspaceLoadStatus);
    await nextPaint();

    try {
      const [projects, settings, installedEditors, nextCompanionState] =
        await Promise.all([
          window.difftray.listRecentProjects(),
          window.difftray.getAppSettings(),
          window.difftray.listInstalledEditors(),
          window.difftray.getCompanionState()
        ]);

      setAppSettings(settings);
      appSettingsRef.current = settings;
      setEditorOptions(installedEditors);
      setCompanionState(nextCompanionState);
      setCompanionPairing(nextCompanionState.activePairing);
      setDiffMode(settings.defaultDiffMode);

      if (!isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        return;
      }

      setRecentProjects(projects);

      for (const project of projects) {
        if (!isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
          return;
        }

        trackWorkspaceLoadTarget(project.id, requestId, true);
        const nextWorkspace = await window.difftray.loadProject(project.id);

        if (!isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
          return;
        }

        if (!nextWorkspace) {
          continue;
        }

        const applied = await applyWorkspace(
          nextWorkspace,
          undefined,
          { appSettings: settings },
          requestId
        );

        if (!applied) {
          return;
        }
        break;
      }

      if (isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        await refreshRecentProjects();
      }
    } catch (caughtError) {
      if (isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        setError(errorMessage(caughtError));
      }
    } finally {
      clearWorkspaceLoadTarget(requestId);
      setHasBootstrapped(true);
      if (isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        updateLoadState("idle");
        setLoadStatus(defaultWorkspaceLoadStatus);
      }
    }
  }

  async function refreshRecentProjects(): Promise<void> {
    const requestId = ++recentProjectsRefreshRequestRef.current;
    const nextProjects = await window.difftray.listRecentProjects();

    if (requestId !== recentProjectsRefreshRequestRef.current) return;

    setRecentProjects((currentProjects) =>
      mergeProjectTabs(currentProjects, nextProjects)
    );
  }

  function queueProjectReviewSummary(projectId: string): void {
    if (
      tabSummaryLoadsInFlightRef.current.has(projectId) ||
      tabSummaryLoadSkippedRef.current.has(projectId)
    ) {
      return;
    }

    const requestVersion = tabSummaryInvalidationRef.current.get(projectId) ?? 0;

    tabSummaryLoadsInFlightRef.current.add(projectId);
    setTabSummaryLoadingProjectIds((currentIds) => {
      const nextIds = new Set(currentIds);

      nextIds.add(projectId);

      return nextIds;
    });

    tabSummaryLoadQueueRef.current = tabSummaryLoadQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        const summary = await window.difftray.getProjectReviewSummary(projectId);

        if ((tabSummaryInvalidationRef.current.get(projectId) ?? 0) !== requestVersion) {
          return;
        }

        if (!summary) {
          tabSummaryLoadSkippedRef.current.add(projectId);
          return;
        }

        setRecentProjects((currentProjects) =>
          currentProjects.map((project) =>
            project.id === projectId ? { ...project, reviewSummary: summary } : project
          )
        );
      })
      .catch(() => {
        if ((tabSummaryInvalidationRef.current.get(projectId) ?? 0) === requestVersion) {
          tabSummaryLoadSkippedRef.current.add(projectId);
        }
      })
      .finally(() => {
        tabSummaryLoadsInFlightRef.current.delete(projectId);
        setTabSummaryLoadingProjectIds((currentIds) => {
          const nextIds = new Set(currentIds);

          nextIds.delete(projectId);

          return nextIds;
        });
      });
  }

  function invalidateProjectReviewSummary(projectId: string): void {
    tabSummaryInvalidationRef.current.set(
      projectId,
      (tabSummaryInvalidationRef.current.get(projectId) ?? 0) + 1
    );
    tabSummaryLoadSkippedRef.current.delete(projectId);
    setRecentProjects((currentProjects) =>
      currentProjects.map((project) =>
        project.id === projectId ? omitProjectReviewSummary(project) : project
      )
    );
  }

  function updateRecentProjectReviewSummary(
    projectId: string,
    summary: ProjectReviewSummaryView
  ): void {
    tabSummaryLoadSkippedRef.current.delete(projectId);
    setRecentProjects((currentProjects) =>
      currentProjects.map((project) => {
        if (
          project.id !== projectId ||
          reviewSummariesEqual(project.reviewSummary, summary)
        ) {
          return project;
        }

        return { ...project, reviewSummary: summary };
      })
    );
  }

  async function applyWorkspace(
    nextWorkspace: ReviewWorkspaceView,
    nextPath?: string,
    options: ApplyWorkspaceOptions = {},
    requestId?: number
  ): Promise<boolean> {
    if (requestId !== undefined && requestId !== workspaceLoadRequestRef.current) {
      return false;
    }
    rememberCurrentDiffScrollPosition();

    const workspaceToApply = carryLoadedDiffsForward(workspaceRef.current, nextWorkspace);

    setLoadStatus(
      withPinnedLoadTitle(
        { detail: workspaceToApply.project.name, title: "Preparing workspace" },
        currentPinnedLoadTitle()
      )
    );
    const [nextSettings, nextBranchRefs, nextRecentCommits] = await Promise.all([
      options.projectSettings
        ? Promise.resolve(options.projectSettings)
        : window.difftray.getProjectSettings(workspaceToApply.project.id),
      options.branchRefs
        ? Promise.resolve(options.branchRefs)
        : window.difftray.listProjectBranchRefs(workspaceToApply.project.id),
      options.recentCommits
        ? Promise.resolve(options.recentCommits)
        : window.difftray.listProjectRecentCommits(workspaceToApply.project.id)
    ]);
    const nextAppSettings = options.appSettings ?? appSettings;

    if (requestId !== undefined && requestId !== workspaceLoadRequestRef.current) {
      return false;
    }

    invalidatePendingSilentWorkspaceRefreshes();
    workspaceCacheRef.current.set(workspaceToApply.project.id, {
      branchRefs: nextBranchRefs,
      recentCommits: nextRecentCommits,
      projectSettings: nextSettings,
      workspace: workspaceToApply
    });
    workspaceRef.current = workspaceToApply;
    invalidatedDisplayedWorkspaceRef.current = undefined;
    setWorkspace(workspaceToApply);
    setProjectSettings(nextSettings);
    setBranchRefs(nextBranchRefs);
    setRecentCommits(nextRecentCommits);
    setBaseRefDraft(
      workspaceToApply.reviewTarget.baseRefName ??
        suggestedBaseRef(nextBranchRefs, workspaceToApply.reviewTarget.headRefName) ??
        ""
    );
    setCommitRefDraft(
      workspaceToApply.reviewTarget.kind === "commit"
        ? (workspaceToApply.reviewTarget.commitSha ?? "")
        : (nextRecentCommits[0]?.sha ?? "")
    );
    setDiffMode(nextAppSettings.defaultDiffMode);
    setFileListWidth(nextSettings.fileListWidth);
    setFileListCollapsed(nextSettings.fileListCollapsed);
    const nextSelectedPath = visiblePathOrFirst(workspaceToApply, nextPath);

    selectedPathRef.current = nextSelectedPath;
    setSelectedPath(nextSelectedPath);
    updateRecentProjectReviewSummary(
      workspaceToApply.project.id,
      projectReviewSummary(workspaceToApply)
    );
    if (!options.preserveSettingsOpen) {
      setSettingsOpen(false);
    }
    return true;
  }

  function invalidatePendingSilentWorkspaceRefreshes(): void {
    workspaceApplyVersionRef.current += 1;
    setLoadingDiffPath(undefined);
    setVisibleLoadingDiffPath(undefined);
  }

  function canApplySilentWorkspaceRefresh(
    projectId: string,
    requestApplyVersion: number
  ): boolean {
    return shouldApplySilentWorkspaceRefresh({
      activeProjectId: workspaceRef.current?.project.id,
      applyVersion: workspaceApplyVersionRef.current,
      loadState: loadStateRef.current,
      paletteOpen: paletteOpenRef.current,
      requestApplyVersion,
      requestProjectId: projectId,
      settingsOpen: settingsOpenRef.current
    });
  }

  async function refreshWorkspaceSilently(projectId: string): Promise<void> {
    const requestApplyVersion = workspaceApplyVersionRef.current;
    const requestId = workspaceLoadRequestRef.current;

    try {
      const nextWorkspace = await window.difftray.loadProject(projectId, {
        reportProgress: false
      });

      if (!canApplySilentWorkspaceRefresh(projectId, requestApplyVersion)) {
        return;
      }

      if (!nextWorkspace) {
        await refreshRecentProjects();
        return;
      }

      const [nextSettings, nextBranchRefs, nextRecentCommits] = await Promise.all([
        window.difftray.getProjectSettings(nextWorkspace.project.id),
        window.difftray.listProjectBranchRefs(nextWorkspace.project.id),
        window.difftray.listProjectRecentCommits(nextWorkspace.project.id)
      ]);

      if (!canApplySilentWorkspaceRefresh(projectId, requestApplyVersion)) {
        return;
      }

      await applyWorkspace(
        nextWorkspace,
        selectedPathRef.current,
        {
          branchRefs: nextBranchRefs,
          recentCommits: nextRecentCommits,
          projectSettings: nextSettings
        },
        requestId
      );
      await refreshRecentProjects();
    } catch (caughtError) {
      if (canApplySilentWorkspaceRefresh(projectId, requestApplyVersion)) {
        setError(errorMessage(caughtError));
      }
    }
  }

  async function runWorkspaceLoad(
    loadWorkspace: () => Promise<ReviewWorkspaceView | null>,
    nextPath?: string,
    initialStatus: WorkspaceLoadStatus = defaultWorkspaceLoadStatus,
    projectToShowWhileLoading?: RecentProjectView,
    projectLoadingDelayMs = 0,
    targetProjectId?: string
  ): Promise<void> {
    let loadingProjectTimeout: number | undefined;
    const requestId = invalidateWorkspaceLoadRequest(workspaceLoadRequestRef);
    const trackedProjectId = targetProjectId ?? projectToShowWhileLoading?.id;

    trackWorkspaceLoadTarget(trackedProjectId, requestId);

    invalidatePendingSilentWorkspaceRefreshes();
    setError(undefined);
    if (projectToShowWhileLoading && projectLoadingDelayMs <= 0) {
      setPendingLoadingProjectId(undefined);
      setLoadingProject(projectToShowWhileLoading);
    } else if (projectToShowWhileLoading) {
      setPendingLoadingProjectId(projectToShowWhileLoading.id);
      loadingProjectTimeout = window.setTimeout(() => {
        if (isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
          setPendingLoadingProjectId(undefined);
          setLoadingProject(projectToShowWhileLoading);
        }
      }, projectLoadingDelayMs);
    } else {
      setPendingLoadingProjectId(undefined);
      setLoadingProject(undefined);
    }
    updateLoadState("loading");
    setLoadStatus(initialStatus);
    await nextPaint();

    try {
      const nextWorkspace = await loadWorkspace();

      if (!isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) return;

      if (nextWorkspace) {
        const applied = await applyWorkspace(nextWorkspace, nextPath, {}, requestId);
        if (!applied) return;
        await refreshRecentProjects();
      } else {
        clearUnavailableDisplayedWorkspaceAfterNull(trackedProjectId);
        await refreshRecentProjects();
      }
    } catch (caughtError) {
      if (isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        clearInvalidatedDisplayedWorkspaceAfterLoadFailure();
        setError(errorMessage(caughtError));
      }
    } finally {
      clearWorkspaceLoadTarget(requestId);
      if (loadingProjectTimeout !== undefined) {
        window.clearTimeout(loadingProjectTimeout);
      }

      if (isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        updateLoadState("idle");
        setLoadStatus(defaultWorkspaceLoadStatus);
        setPendingLoadingProjectId((currentProjectId) =>
          currentProjectId === projectToShowWhileLoading?.id
            ? undefined
            : currentProjectId
        );
        setLoadingProject((currentProject) =>
          currentProject?.id === projectToShowWhileLoading?.id
            ? undefined
            : currentProject
        );
      }
    }
  }

  async function openProject(): Promise<void> {
    await runWorkspaceLoad(() => window.difftray.openProject(), undefined, {
      detail: "Waiting for repository selection",
      title: "Opening repository"
    });
  }

  async function openRepositoryPicker(folderPath?: string): Promise<void> {
    setError(undefined);
    closeTransientOverlays();
    const requestId = ++repositoryPickerRequestRef.current;

    try {
      const [known, catalog, roots] = await Promise.all([
        window.difftray.listKnownProjects(),
        window.difftray.listRepositoryCatalog(),
        // A folder added a moment ago is not in the roots state yet; its scan
        // status comes from here.
        folderPath ? window.difftray.listRepositorySearchRoots() : undefined
      ]);
      if (requestId !== repositoryPickerRequestRef.current) return;
      setKnownProjects(known);
      setRepositoryCatalog(catalog);
      if (roots) setRepositorySearchRoots(roots);
      setRepositoryPickerFolder(folderPath);
      setRepositoryPickerOpen(true);
    } catch (caughtError) {
      if (requestId === repositoryPickerRequestRef.current) {
        setError(errorMessage(caughtError));
      }
    }
  }

  function closeRepositoryPicker(): void {
    repositoryPickerRequestRef.current += 1;
    setRepositoryPickerOpen(false);
    setRepositoryPickerFolder(undefined);
  }

  async function selectRepositoryPickerItem(item: RepositoryPickerItem): Promise<void> {
    closeRepositoryPicker();

    if (item.state === "open") {
      await loadProject(item.project.id);
      return;
    }

    if (item.state === "catalog") {
      await runWorkspaceLoad(
        () => window.difftray.openRepositoryCatalogEntry(item.project.id),
        undefined,
        { detail: item.project.name, title: "Opening repository" },
        projectToShowWhileLoading(item)
      );
      return;
    }

    await runWorkspaceLoad(
      () => window.difftray.openKnownProject(item.project.id),
      undefined,
      {
        detail: item.project.name,
        title: "Opening repository"
      },
      item.project
    );
  }

  async function refreshWorktreeLabels(): Promise<void> {
    const requestId = ++labelRefreshRequestRef.current;
    const projectId = activeProjectIdRef.current;
    const { projects: nextProjects, worktrees: nextWorktrees } =
      await loadLabelRefresh(projectId);
    // A later label change started a newer refresh; let it win.
    if (requestId !== labelRefreshRequestRef.current) return;

    setRecentProjects((currentProjects) =>
      mergeProjectTabs(currentProjects, nextProjects)
    );
    setWorkspace((current) =>
      current
        ? { ...current, project: withProjectLabel(current.project, nextProjects) }
        : current
    );
    if (nextWorktrees && activeProjectIdRef.current === projectId) {
      setWorktrees(nextWorktrees);
    }
  }

  function openLabelEditor(projectId: string, worktree: RepositoryWorktreeView): void {
    const requestId = ++labelEditorRequestRef.current;
    setLabelEditor({
      ...(worktree.customLabel ? { initialLabel: worktree.customLabel } : {}),
      projectId,
      requestId,
      subject: `${gitWorktreeName(worktree)} · ${worktree.displayPath}`,
      worktreeId: worktree.id
    });
  }

  async function openProjectLabelEditor(project: RecentProjectView): Promise<void> {
    const requestId = ++labelEditorRequestRef.current;
    setLabelEditor({
      ...(project.customLabel ? { initialLabel: project.customLabel } : {}),
      projectId: project.id,
      requestId,
      subject: project.path,
      targetPending: true
    });

    await resolveLabelEditorTarget(requestId, project.id);
  }

  async function retryLabelEditorTarget(): Promise<void> {
    const editor = labelEditor;
    if (!editor) return;

    setLabelEditor((current) => {
      if (current?.requestId !== editor.requestId) return current;
      const next: Record<string, unknown> = { ...current, targetPending: true };
      delete next.targetError;
      return next as WorktreeLabelEditorState;
    });
    await resolveLabelEditorTarget(editor.requestId, editor.projectId);
  }

  async function resolveLabelEditorTarget(
    requestId: number,
    projectId: string
  ): Promise<void> {
    const resolved = await currentWorktreeForLabel(projectId);
    if (requestId !== labelEditorRequestRef.current) return;

    setLabelEditor((current) =>
      current?.requestId !== requestId
        ? current
        : "worktree" in resolved
          ? {
              ...current,
              subject: `${gitWorktreeName(resolved.worktree)} · ${resolved.worktree.displayPath}`,
              targetPending: false,
              worktreeId: resolved.worktree.id
            }
          : { ...current, targetError: resolved.error, targetPending: false }
    );
  }

  async function saveWorktreeLabel(label: string): Promise<void> {
    const editor = labelEditor;
    if (!editor?.worktreeId) return;

    try {
      await window.difftray.setWorktreeLabel(editor.projectId, editor.worktreeId, label);
    } catch (caughtError) {
      throw new Error(ipcErrorMessage(caughtError), { cause: caughtError });
    }

    if (editor.requestId === labelEditorRequestRef.current) {
      labelEditorRequestRef.current += 1;
      setLabelEditor(undefined);
    }
  }

  async function resetWorktreeLabel(
    projectId: string,
    worktreeId: string
  ): Promise<void> {
    setError(undefined);
    try {
      await window.difftray.setWorktreeLabel(projectId, worktreeId, null);
    } catch (caughtError) {
      setError(ipcErrorMessage(caughtError));
    }
  }

  async function resetProjectLabel(project: RecentProjectView): Promise<void> {
    setError(undefined);
    const resolved = await currentWorktreeForLabel(project.id);

    if ("error" in resolved) {
      setError(resolved.error);
      return;
    }

    await resetWorktreeLabel(project.id, resolved.worktree.id);
  }

  async function openWorktreePicker(project: RecentProjectView): Promise<void> {
    closeTransientOverlays();
    const requestId = ++worktreePickerRequestRef.current;
    worktreePickerTargetRef.current = { projectId: project.id, requestId };
    setError(undefined);

    try {
      const nextWorktrees = await window.difftray.listProjectWorktrees(project.id);
      if (
        requestId !== worktreePickerRequestRef.current ||
        activeProjectIdRef.current !== project.id
      ) {
        return;
      }
      setWorktrees(nextWorktrees);
      setWorktreePickerProject(project);
    } catch (caughtError) {
      if (requestId === worktreePickerRequestRef.current) {
        setError(errorMessage(caughtError));
      }
    } finally {
      if (requestId === worktreePickerRequestRef.current) {
        worktreePickerTargetRef.current = undefined;
      }
    }
  }

  async function selectWorktree(worktree: RepositoryWorktreeView): Promise<void> {
    invalidateWorktreePathCopyRequest(worktreePathCopyRequestRef);
    worktreePickerRequestRef.current += 1;
    worktreePickerTargetRef.current = undefined;
    const sourceProject = worktreePickerProject;

    if (!sourceProject || worktree.state === "current") {
      setWorktreePickerProject(undefined);
      return;
    }

    setWorktreePickerProject(undefined);

    if (worktree.state === "open") {
      const openProject = recentProjects.find(
        (project) => project.path === worktree.displayPath
      );

      if (openProject) {
        await loadProject(openProject.id);
        return;
      }
    }

    await runWorkspaceLoad(
      () => window.difftray.openProjectWorktree(sourceProject.id, worktree.id),
      undefined,
      { detail: worktree.displayName, title: "Opening worktree" }
    );
  }

  async function loadProject(projectId: string): Promise<void> {
    const cachedWorkspace = workspaceCacheRef.current.get(projectId);

    if (cachedWorkspace) {
      const requestId = invalidateWorkspaceLoadRequest(workspaceLoadRequestRef);
      const refreshAfterSwitch = shouldRefreshCachedWorkspaceAfterTabSwitch({
        activeProjectId: workspaceRef.current?.project.id,
        loadState: loadStateRef.current,
        nextProjectId: projectId,
        paletteOpen: paletteOpenRef.current,
        settingsOpen: settingsOpenRef.current
      });

      invalidatePendingSilentWorkspaceRefreshes();
      setError(undefined);
      trackWorkspaceLoadTarget(projectId, requestId);
      try {
        if (
          !(await applyWorkspace(
            cachedWorkspace.workspace,
            selectedPathByProjectRef.current.get(projectId),
            {
              branchRefs: cachedWorkspace.branchRefs,
              recentCommits: cachedWorkspace.recentCommits,
              projectSettings: cachedWorkspace.projectSettings
            },
            requestId
          ))
        ) {
          return;
        }
      } finally {
        clearWorkspaceLoadTarget(requestId);
      }

      setPendingLoadingProjectId(undefined);
      setLoadingProject(undefined);

      if (loadStateRef.current === "loading") {
        updateLoadState("idle");
        setLoadStatus(defaultWorkspaceLoadStatus);
      }

      if (refreshAfterSwitch) {
        void refreshWorkspaceSilently(projectId);
      }

      return;
    }

    const projectToLoad = recentProjects.find((project) => project.id === projectId);

    await runWorkspaceLoad(
      () => window.difftray.loadProject(projectId),
      undefined,
      {
        detail: projectToLoad?.name ?? "Repository",
        title: "Loading repository"
      },
      projectToLoad,
      tabSwitchLoaderDelayMs(projectToLoad),
      projectId
    );
  }

  async function closeProject(projectId: string): Promise<void> {
    await removeProjectTab(projectId, "Closing repository", () =>
      window.difftray.closeProject(projectId)
    );
  }

  async function forgetRepository(project: RecentProjectView | undefined): Promise<void> {
    if (
      !project ||
      !window.confirm(
        `Forget ${project.name}? This permanently removes its saved review marks, comments, and settings from Difftray.`
      )
    ) {
      return;
    }

    setPaletteOpen(false);
    await removeProjectTab(project.id, "Forgetting repository", () =>
      window.difftray.forgetProject(project.id)
    );
  }

  /** Drops a held follow replay of a project that closed or vanished. */
  function clearPendingFollowReplay(projectId: string | undefined): void {
    if (
      projectId !== undefined &&
      pendingFollowReplayRef.current?.projectId === projectId
    )
      pendingFollowReplayRef.current = undefined;
  }

  async function removeProjectTab(
    projectId: string,
    title: string,
    remove: () => Promise<readonly RecentProjectView[]>,
    options: { readonly pinTitle?: boolean } = {}
  ): Promise<void> {
    clearPendingFollowReplay(projectId);
    const recentProjectsRequestId = ++recentProjectsRefreshRequestRef.current;
    const { closingActiveProject, displayedProjectClosed } = projectTabRemovalDisposition(
      workspaceRef.current?.project.id,
      projectId,
      workspaceLoadTargetRef.current
    );
    const closedProjectIndex = recentProjects.findIndex(
      (project) => project.id === projectId
    );

    setTabDragCancelKey((key) => key + 1);
    setLoadingProject((currentProject) =>
      currentProject?.id === projectId ? undefined : currentProject
    );
    setPendingLoadingProjectId((currentProjectId) =>
      currentProjectId === projectId ? undefined : currentProjectId
    );

    const worktreePickerProjectId =
      worktreePickerProject?.id ?? worktreePickerTargetRef.current?.projectId;
    if (
      shouldDismissWorktreePickerForProjectRemoval(worktreePickerProjectId, projectId)
    ) {
      invalidateWorktreePathCopyRequest(worktreePathCopyRequestRef);
      worktreePickerRequestRef.current += 1;
      worktreePickerTargetRef.current = undefined;
      setWorktreePickerProject(undefined);
      setWorktrees([]);
    }

    if (displayedProjectClosed && !closingActiveProject) {
      invalidatedDisplayedWorkspaceRef.current = projectId;
    }

    if (!closingActiveProject) {
      setError(undefined);
      workspaceCacheRef.current.delete(projectId);
      selectedPathByProjectRef.current.delete(projectId);

      try {
        const nextProjects = await remove();
        if (recentProjectsRequestId === recentProjectsRefreshRequestRef.current) {
          setRecentProjects((currentProjects) =>
            reconcileProjectTabsAfterRemoval(
              currentProjects,
              projectId,
              nextProjects,
              "current"
            )
          );
        }
      } catch (caughtError) {
        if (recentProjectsRequestId === recentProjectsRefreshRequestRef.current) {
          setError(errorMessage(caughtError));
        }
      }
      return;
    }

    const requestId = invalidateWorkspaceLoadRequest(workspaceLoadRequestRef);

    if (options.pinTitle) pinnedLoadTitleRef.current = { requestId, title };
    setError(undefined);
    invalidatePendingSilentWorkspaceRefreshes();
    updateLoadState("loading");
    setLoadStatus({
      detail: "Updating open repositories",
      title
    });
    await nextPaint();

    if (!isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
      return;
    }

    try {
      workspaceCacheRef.current.delete(projectId);
      selectedPathByProjectRef.current.delete(projectId);
      const nextProjects = await remove();
      if (!isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        return;
      }
      const recentProjectsRequestMode =
        recentProjectsRequestId === recentProjectsRefreshRequestRef.current
          ? "current"
          : "stale";
      const orderedNextProjects = reconcileProjectTabsAfterRemoval(
        recentProjects,
        projectId,
        nextProjects,
        recentProjectsRequestMode
      );

      setRecentProjects((currentProjects) =>
        reconcileProjectTabsAfterRemoval(
          currentProjects,
          projectId,
          nextProjects,
          recentProjectsRequestId === recentProjectsRefreshRequestRef.current
            ? "current"
            : "stale"
        )
      );

      const replacementIndex =
        orderedNextProjects.length === 0
          ? 0
          : Math.min(Math.max(closedProjectIndex, 0), orderedNextProjects.length - 1);
      const reconciledCandidateProjects =
        orderedNextProjects.length === 0
          ? []
          : [
              ...orderedNextProjects.slice(replacementIndex),
              ...orderedNextProjects.slice(0, replacementIndex)
            ];
      const candidateProjects = openReplacementWorkspaceCandidates(
        reconciledCandidateProjects,
        nextProjects
      );

      const replacement = await loadReplacementWorkspace(
        candidateProjects,
        async (project) => {
          if (!isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
            return undefined;
          }

          trackWorkspaceLoadTarget(project.id, requestId);

          try {
            return (await window.difftray.loadProject(project.id)) ?? undefined;
          } finally {
            clearWorkspaceLoadTarget(requestId);
          }
        }
      );

      if (!isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        return;
      }

      if (replacement.kind === "loaded") {
        const applied = await applyWorkspace(
          replacement.workspace,
          undefined,
          {},
          requestId
        );
        if (
          !applied ||
          !isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)
        ) {
          return;
        }
        await refreshRecentProjects();
        return;
      }

      clearDisplayedWorkspace();
      try {
        await refreshRecentProjects();
      } catch (refreshError) {
        if (replacement.firstError === undefined) {
          throw refreshError;
        }
      }
      if (replacement.firstError !== undefined) {
        setError(errorMessage(replacement.firstError));
      }
    } catch (caughtError) {
      if (isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        try {
          await refreshRecentProjects();
        } catch {
          // Preserve the original replacement/removal error below.
        }
        setError(errorMessage(caughtError));
      }
    } finally {
      if (pinnedLoadTitleRef.current?.requestId === requestId) {
        pinnedLoadTitleRef.current = undefined;
      }
      if (isWorkspaceLoadRequestCurrent(requestId, workspaceLoadRequestRef)) {
        updateLoadState("idle");
        setLoadStatus(defaultWorkspaceLoadStatus);
      }
    }
  }

  async function refreshWorkspace(): Promise<void> {
    if (!workspace) {
      return;
    }

    await runWorkspaceLoad(
      () => window.difftray.loadProject(workspace.project.id),
      selectedFile?.path,
      {
        detail: workspace.project.name,
        title: "Refreshing repository"
      },
      undefined,
      0,
      workspace.project.id
    );
  }

  function openActiveProjectInFinder(): void {
    const activeWorkspace = workspaceRef.current;

    if (!activeWorkspace) {
      return;
    }

    const projectId = activeWorkspace.project.id;
    const requestId = ++openProjectInFinderRequestRef.current;
    setError(undefined);
    void window.difftray.openProjectInFinder(projectId).catch((caughtError: unknown) => {
      if (
        requestId === openProjectInFinderRequestRef.current &&
        projectId === activeProjectIdRef.current
      ) {
        setError(errorMessage(caughtError));
      }
    });
  }

  function handleProjectsOpened(event: ProjectsOpenedEvent): void {
    const { focusProjectId, agentOpenRequestId, expectedReviewTargetId } = event;
    if (agentOpenRequestId && expectedReviewTargetId) {
      const request = {
        requestId: agentOpenRequestId,
        projectId: focusProjectId,
        reviewTargetId: expectedReviewTargetId
      };
      const shown = workspaceRef.current;
      if (
        loadStateRef.current === "idle" &&
        !workspaceLoadTargetRef.current &&
        isAgentOpenAlreadyShown(
          shown && { projectId: shown.project.id, reviewTargetId: shown.reviewTarget.id },
          request
        )
      ) {
        // Already on screen: keep the loaded diff, selection and scroll.
        const loadId = workspaceLoadRequestRef.current;
        agentSelectionRef.current.begin(request, loadId);
        agentSelectionRef.current.committed(
          request.projectId,
          request.reviewTargetId,
          loadId
        );
        return;
      }
      const loadId = invalidateWorkspaceLoadRequest(workspaceLoadRequestRef);
      agentSelectionRef.current.begin(request, loadId);
      trackWorkspaceLoadTarget(focusProjectId, loadId);
      void (async () => {
        try {
          await refreshRecentProjects();
          if (loadId !== workspaceLoadRequestRef.current) return;
          const next = await window.difftray.loadProject(focusProjectId);
          if (loadId !== workspaceLoadRequestRef.current) return;
          if (!next) throw new Error("Repository could not be loaded.");
          await applyWorkspace(next, undefined, {}, loadId);
        } catch (error) {
          agentSelectionRef.current.failed(agentOpenRequestId);
          if (loadId === workspaceLoadRequestRef.current) setError(errorMessage(error));
        } finally {
          clearWorkspaceLoadTarget(loadId);
          if (loadId === workspaceLoadRequestRef.current) {
            updateLoadState("idle");
            setLoadStatus(defaultWorkspaceLoadStatus);
            setPendingLoadingProjectId(undefined);
            setLoadingProject(undefined);
          }
        }
      })();
      return;
    }
    const requestId = ++projectsOpenedRequestRef.current;
    projectsOpenedTargetRef.current = { projectId: focusProjectId, requestId };
    void refreshRecentProjects()
      .then(async () => {
        if (requestId === projectsOpenedRequestRef.current) {
          await loadProject(focusProjectId);
        }
      })
      .catch((caughtError: unknown) => {
        if (requestId === projectsOpenedRequestRef.current) {
          setError(errorMessage(caughtError));
        }
      })
      .finally(() => {
        if (projectsOpenedTargetRef.current?.requestId === requestId) {
          projectsOpenedTargetRef.current = undefined;
        }
      });
  }

  function handleProjectClosed({ projectId, reason }: ProjectClosedEvent): void {
    clearPendingFollowReplay(projectId);
    if (
      shouldIgnoreProjectClosedEvent({
        displayedProjectId: workspaceRef.current?.project.id,
        loadTargetProjectId: workspaceLoadTargetRef.current?.projectId,
        projectId,
        reason,
        tabProjectIds: recentProjects.map((project) => project.id)
      })
    ) {
      return;
    }
    if (
      shouldCancelProjectsOpenedRequest(
        projectsOpenedTargetRef.current?.projectId,
        projectId
      )
    ) {
      projectsOpenedRequestRef.current += 1;
      projectsOpenedTargetRef.current = undefined;
    }
    void removeProjectTab(
      projectId,
      projectClosedLoadTitle(reason),
      () => window.difftray.listRecentProjects(),
      { pinTitle: reason === "vanished" }
    );
  }

  async function runRepositorySearchRootAction(
    action: () => Promise<unknown>
  ): Promise<void> {
    setError(undefined);

    try {
      await action();
      const [roots, suggestions] = await Promise.all([
        window.difftray.listRepositorySearchRoots(),
        window.difftray.listRepositorySearchRootSuggestions()
      ]);
      setRepositorySearchRoots(roots);
      setRepositorySearchRootSuggestions(suggestions);
    } catch (caughtError) {
      setError(errorMessage(caughtError));
    }
  }

  function handleApplicationCommand(command: ApplicationCommand): void {
    const activeWorkspace = workspaceRef.current;

    if (!canRunApplicationCommand(loadStateRef.current, settingsOpenRef.current)) {
      return;
    }

    switch (command) {
      case "open-settings":
        void openSettings();
        return;
      case "file-show-in-finder":
        void showFileInFinder();
        return;
      case "repository-close":
        closeTransientOverlays();
        if (activeWorkspace) void closeProject(activeWorkspace.project.id);
        return;
      case "repository-forget":
        closeTransientOverlays();
        if (activeWorkspace) void forgetRepository(activeWorkspace.project);
        return;
      case "repository-refresh":
        closeTransientOverlays();
        void refreshWorkspace();
        return;
      case "repository-show-in-finder":
        openActiveProjectInFinder();
        return;
      case "repository-worktrees":
        if (activeWorkspace) void openWorktreePicker(activeWorkspace.project);
        return;
      case "view-filter-files":
        focusFileFilter();
        return;
      case "view-go-to-file":
        if (activeWorkspace) openPalette("files");
        return;
      case "view-split-diff":
        setAndPersistDiffMode("split");
        return;
      case "view-toggle-file-list":
        toggleFileListCollapsed();
        return;
      case "view-toggle-ignore-whitespace":
        void persistAppSettings({
          hideWhitespaceOnlyChanges: !appSettings.hideWhitespaceOnlyChanges
        });
        return;
      case "view-toggle-rendered-view":
        toggleSelectedViewMode();
        return;
      case "view-toggle-wrap-lines":
        void persistAppSettings({ wrapDiffLines: !appSettings.wrapDiffLines });
        return;
      case "view-unified-diff":
        setAndPersistDiffMode("unified");
    }
  }

  function projectChangeRefreshState(eventProjectId: string) {
    return {
      activeProjectId: workspace?.project.id,
      droppedRepositoryPreviewOpen: droppedRepositoryPreview.length > 0,
      eventProjectId,
      externalDropActive,
      loadState,
      paletteOpen,
      repositoryPickerOpen,
      settingsOpen,
      worktreePickerOpen: worktreePickerProject !== undefined
    };
  }

  async function handleProjectChanged(event: ProjectChangedEvent): Promise<void> {
    workspaceCacheRef.current.delete(event.projectId);
    invalidateProjectReviewSummary(event.projectId);
    const refreshState = projectChangeRefreshState(event.projectId);

    const { followed } = event;

    if (
      followed &&
      isFollowDestinationShown(workspace, event.projectId, followed.toSha)
    ) {
      if (pendingFollowReplayRef.current?.projectId === event.projectId)
        pendingFollowReplayRef.current = undefined;
      setStoredFollowNotice({ projectId: event.projectId, notice: followed });
      return;
    }

    const agentOpenPending = agentSelectionRef.current.isPending();

    if (shouldHoldProjectChangeForReplay(event.reasons, refreshState, agentOpenPending)) {
      pendingFollowReplayRef.current = {
        projectId: event.projectId,
        ...(followed ? { followed } : {})
      };
      // A reload now would turn the agent open busy; the replay waits for it.
      if (agentOpenPending) return;
    }

    if (loadState === "loading") {
      return;
    }

    if (shouldReloadWorkspaceAfterProjectChange(refreshState)) {
      if (pendingFollowReplayRef.current?.projectId === event.projectId)
        pendingFollowReplayRef.current = undefined;
      if (followed)
        setStoredFollowNotice({ projectId: event.projectId, notice: followed });
      await runWorkspaceLoad(
        () => window.difftray.loadProject(event.projectId),
        selectedFile?.path,
        {
          detail: "Local changes changed",
          title: "Refreshing repository"
        },
        undefined,
        0,
        event.projectId
      );
      return;
    }

    await refreshRecentProjects();
  }

  async function openSettings(): Promise<void> {
    closeTransientOverlays();
    const requestId = ++settingsRequestRef.current;
    settingsLoadingRequestRef.current = requestId;
    setError(undefined);
    updateLoadState("loading");
    setLoadStatus({
      detail: "Reading current preferences",
      title: "Opening settings"
    });
    await nextPaint();

    try {
      // Do not read settings while an optimistic autosave or companion toggle is
      // in flight. If a newer write starts while we are waiting or fetching, its
      // completion owns the state and this request must not install an older
      // snapshot.
      const saveGeneration = appSettingsSaveGenerationRef.current;
      const companionGeneration = companionToggleGenerationRef.current;
      await appSettingsSaveQueueRef.current;
      await companionToggleQueueRef.current;
      if (
        saveGeneration !== appSettingsSaveGenerationRef.current ||
        companionGeneration !== companionToggleGenerationRef.current
      ) {
        return;
      }

      const [nextAppSettings, nextCompanionState, nextRoots, nextRootSuggestions] =
        await Promise.all([
          window.difftray.getAppSettings(),
          window.difftray.getCompanionState(),
          window.difftray.listRepositorySearchRoots(),
          window.difftray.listRepositorySearchRootSuggestions()
        ]);
      const nextProjectSettings = workspace
        ? await window.difftray.getProjectSettings(workspace.project.id)
        : defaultProjectSettings;

      if (
        requestId !== settingsRequestRef.current ||
        saveGeneration !== appSettingsSaveGenerationRef.current ||
        companionGeneration !== companionToggleGenerationRef.current
      ) {
        return;
      }

      setAppSettings(nextAppSettings);
      appSettingsRef.current = nextAppSettings;
      setProjectSettings(nextProjectSettings);
      setCompanionState(nextCompanionState);
      setCompanionPairing(nextCompanionState.activePairing);
      setRepositorySearchRoots(nextRoots);
      setRepositorySearchRootSuggestions(nextRootSuggestions);
      setSettingsOpen(true);
    } catch (caughtError) {
      if (requestId === settingsRequestRef.current) {
        setError(errorMessage(caughtError));
      }
    } finally {
      if (settingsLoadingRequestRef.current === requestId) {
        settingsLoadingRequestRef.current = undefined;
        updateLoadState("idle");
        setLoadStatus(defaultWorkspaceLoadStatus);
      }
    }
  }

  function closeSettings(): void {
    cancelPendingSettingsOpen();
    setSettingsOpen(false);
  }

  function openPalette(mode: PaletteMode): void {
    closeTransientOverlays();
    setPaletteMode(mode);
    setPaletteQuery("");
    setPaletteOpen(true);
  }

  function closePalette(): void {
    setPaletteOpen(false);
    setPaletteQuery("");
  }

  function closeTransientOverlays(): void {
    closeRepositoryPicker();
    invalidateWorktreePathCopyRequest(worktreePathCopyRequestRef);
    worktreePickerRequestRef.current += 1;
    worktreePickerTargetRef.current = undefined;
    cancelPendingSettingsOpen();
    droppedRepositoryPreviewRequestRef.current += 1;
    setPaletteOpen(false);
    setSettingsOpen(false);
    setRepositoryPickerOpen(false);
    setRepositoryPickerFolder(undefined);
    setWorktreePickerProject(undefined);
    setDroppedRepositoryPreview([]);
  }

  function cancelPendingSettingsOpen(): void {
    settingsRequestRef.current += 1;
    if (settingsLoadingRequestRef.current === undefined) return;
    settingsLoadingRequestRef.current = undefined;
    updateLoadState("idle");
    setLoadStatus(defaultWorkspaceLoadStatus);
  }

  function toggleCompanion(enabled: boolean): Promise<void> {
    const generation = ++companionToggleGenerationRef.current;
    const nextSettings = {
      ...appSettingsRef.current,
      companionEnabled: enabled
    };
    appSettingsRef.current = nextSettings;
    setAppSettings(nextSettings);

    const operation = companionToggleQueueRef.current.then(async () => {
      try {
        await appSettingsSaveQueueRef.current;
        const nextState = await window.difftray.setCompanionEnabled(enabled);

        if (generation !== companionToggleGenerationRef.current) return;

        setCompanionState(nextState);
        setCompanionPairing(nextState.activePairing);
        const savedSettings = {
          ...appSettingsRef.current,
          companionEnabled: nextState.enabled
        };
        appSettingsRef.current = savedSettings;
        setAppSettings(savedSettings);
      } catch (caughtError) {
        if (generation !== companionToggleGenerationRef.current) return;

        setError(errorMessage(caughtError));
        const restoredState = await window.difftray.getCompanionState();

        if (generation !== companionToggleGenerationRef.current) return;

        setCompanionState(restoredState);
        setCompanionPairing(restoredState.activePairing);
        const restoredSettings = {
          ...appSettingsRef.current,
          companionEnabled: restoredState.enabled
        };
        appSettingsRef.current = restoredSettings;
        setAppSettings(restoredSettings);
      }
    });

    companionToggleQueueRef.current = operation.catch(() => undefined);
    return operation;
  }

  async function startCompanionPairing(): Promise<void> {
    try {
      const pairing = await window.difftray.startCompanionPairing();
      setCompanionPairing(pairing);
      const nextState = await window.difftray.getCompanionState();
      setCompanionState(nextState);
    } catch (caughtError) {
      setError(errorMessage(caughtError));
    }
  }

  async function cancelCompanionPairing(): Promise<void> {
    try {
      const nextState = await window.difftray.cancelCompanionPairing();
      setCompanionState(nextState);
      setCompanionPairing(nextState.activePairing);
    } catch (caughtError) {
      setError(errorMessage(caughtError));
    }
  }

  async function respondToCompanionPairRequest(
    input: RespondToCompanionPairRequestInput
  ): Promise<void> {
    try {
      const nextState = await window.difftray.respondToCompanionPairRequest(input);
      setCompanionState(nextState);
      setCompanionPairing(nextState.activePairing);
    } catch (caughtError) {
      setError(errorMessage(caughtError));
    }
  }

  async function revokeCompanionDevice(id: string): Promise<void> {
    try {
      const nextState = await window.difftray.revokeCompanionDevice(id);
      setCompanionState(nextState);
      setCompanionPairing(nextState.activePairing);
    } catch (caughtError) {
      setError(errorMessage(caughtError));
    }
  }

  async function persistProjectSettings(
    patch: Partial<ProjectSettingsView>
  ): Promise<void> {
    const settingsWorkspace = workspace;

    if (!settingsWorkspace) {
      return;
    }

    const completion = captureWorkspaceScopedCompletion(settingsWorkspace.project.id);
    const nextSettings = {
      ...projectSettings,
      ...patch,
      projectId: settingsWorkspace.project.id
    };
    setProjectSettings(nextSettings);

    try {
      const savedSettings = await window.difftray.updateProjectSettings({
        fileListCollapsed: nextSettings.fileListCollapsed,
        fileListWidth: nextSettings.fileListWidth,
        projectId: settingsWorkspace.project.id
      });

      if (!canApplyWorkspaceScopedCompletion(completion)) {
        return;
      }

      const currentWorkspace = workspaceRef.current;

      if (!currentWorkspace) {
        return;
      }

      setProjectSettings(savedSettings);
      workspaceCacheRef.current.set(settingsWorkspace.project.id, {
        branchRefs,
        recentCommits,
        projectSettings: savedSettings,
        workspace: currentWorkspace
      });
    } catch (caughtError) {
      if (canApplyWorkspaceScopedCompletion(completion)) {
        setError(errorMessage(caughtError));
      }
    }
  }

  function persistAppSettings(patch: Partial<AppSettingsView>): Promise<void> {
    const nextSettings = {
      ...appSettingsRef.current,
      ...patch
    };

    const settingsError = editorSettingsError(nextSettings);

    if (settingsError) {
      setError(settingsError);
      return Promise.resolve();
    }

    const generation = ++appSettingsSaveGenerationRef.current;
    appSettingsRef.current = nextSettings;
    if (patch.showGeneratedFiles !== undefined) {
      appSettingsWorkspaceReloadPendingRef.current = true;
    }
    if (patch.defaultDiffMode !== undefined) {
      setDiffMode(patch.defaultDiffMode);
    }
    setError(undefined);
    setAppSettings(nextSettings);

    const save = appSettingsSaveQueueRef.current.then(async () => {
      try {
        const savedSettings = await window.difftray.updateAppSettings(
          updateAppSettingsInput(appSettingsRef.current)
        );

        if (generation !== appSettingsSaveGenerationRef.current) {
          return;
        }

        appSettingsRef.current = savedSettings;
        setAppSettings(savedSettings);

        if (!appSettingsWorkspaceReloadPendingRef.current) {
          return;
        }

        const settingsWorkspace = workspaceRef.current;

        if (!settingsWorkspace) {
          appSettingsWorkspaceReloadPendingRef.current = false;
          return;
        }

        const completion = captureWorkspaceScopedCompletion(settingsWorkspace.project.id);
        const nextWorkspace = await window.difftray.loadProject(
          settingsWorkspace.project.id
        );

        if (
          generation !== appSettingsSaveGenerationRef.current ||
          !nextWorkspace ||
          !canApplyWorkspaceScopedCompletion(completion)
        ) {
          return;
        }

        const applied = await applyWorkspace(
          nextWorkspace,
          visiblePathOrFirst(nextWorkspace, selectedPathRef.current),
          { appSettings: savedSettings, preserveSettingsOpen: true }
        );

        if (applied && generation === appSettingsSaveGenerationRef.current) {
          appSettingsWorkspaceReloadPendingRef.current = false;
        }
      } catch (caughtError) {
        if (generation !== appSettingsSaveGenerationRef.current) {
          return;
        }

        setError(errorMessage(caughtError));
        try {
          const restoredSettings = await window.difftray.getAppSettings();

          if (generation === appSettingsSaveGenerationRef.current) {
            appSettingsRef.current = restoredSettings;
            setAppSettings(restoredSettings);
            setDiffMode(restoredSettings.defaultDiffMode);
          }
        } catch {
          // Keep the optimistic state and the original persistence error visible.
        }
      }
    });

    appSettingsSaveQueueRef.current = save.catch(() => undefined);
    return save;
  }

  function setAndPersistDiffMode(mode: DiffMode): void {
    const scrollPosition = diffSurfaceRef.current
      ? normalizeDiffScrollPosition({
          left: diffSurfaceRef.current.scrollLeft,
          top: diffSurfaceRef.current.scrollTop
        })
      : topDiffScrollPosition;

    if (selectedDiffScrollKey) {
      rememberDiffScrollPosition(selectedDiffScrollKey, scrollPosition);
    }

    setDiffMode(mode);
    window.setTimeout(() => {
      if (diffSurfaceRef.current) {
        diffSurfaceRef.current.scrollLeft = scrollPosition.left;
        diffSurfaceRef.current.scrollTop = scrollPosition.top;
      }
    }, 0);
    void persistAppSettings({ defaultDiffMode: mode });
  }

  async function setProjectDiffTarget(
    mode: ReviewDiffTargetMode,
    refName?: string
  ): Promise<void> {
    if (!workspace) {
      return;
    }

    if (mode === "branch") {
      const nextBaseRef = (refName ?? baseRefDraft).trim();

      if (nextBaseRef.length === 0) {
        setError("Choose a base branch before switching to branch diff.");
        return;
      }

      setBaseRefDraft(nextBaseRef);
      await runWorkspaceLoad(
        () =>
          window.difftray.updateProjectDiffTarget({
            baseRefName: nextBaseRef,
            mode: "branch",
            projectId: workspace.project.id
          }),
        selectedFile?.path,
        {
          detail: nextBaseRef,
          title: "Switching diff target"
        }
      );
      return;
    }

    if (mode === "commit") {
      const nextCommitRef = (refName ?? commitRefDraft).trim();

      if (nextCommitRef.length === 0) {
        setError("Choose a commit before switching to commit diff.");
        return;
      }

      setCommitRefDraft(nextCommitRef);
      await runWorkspaceLoad(
        () =>
          window.difftray.updateProjectDiffTarget({
            commitRef: nextCommitRef,
            mode: "commit",
            projectId: workspace.project.id
          }),
        selectedFile?.path,
        {
          detail: nextCommitRef,
          title: "Switching diff target"
        }
      );
      return;
    }

    await runWorkspaceLoad(
      () =>
        window.difftray.updateProjectDiffTarget({
          mode: "working_tree",
          projectId: workspace.project.id
        }),
      selectedFile?.path,
      {
        detail: workspace.project.name,
        title: "Switching diff target"
      }
    );
  }

  function toggleFileListCollapsed(): void {
    const nextCollapsed = !fileListCollapsed;
    setFileListCollapsed(nextCollapsed);
    void persistProjectSettings({ fileListCollapsed: nextCollapsed });
  }

  function setFileFilterQuery(query: string): void {
    setFileFilter({
      query,
      review: scopedFileFilter.review,
      scope: currentFileFilterScope
    });
  }

  function setFileReviewFilter(review: ReviewFilter): void {
    setFileFilter({
      query: scopedFileFilter.query,
      review,
      scope: currentFileFilterScope
    });
  }

  function clearFileFilter(): void {
    setFileFilter({ query: "", review: "all", scope: currentFileFilterScope });
  }

  function focusFileFilter(): void {
    if (!workspace) {
      return;
    }

    closeTransientOverlays();

    if (fileListCollapsed) {
      toggleFileListCollapsed();
    }

    // The field mounts with the file list, which may only now be expanding.
    requestAnimationFrame(() => {
      fileFilterInputRef.current?.focus();
      fileFilterInputRef.current?.select();
    });
  }

  function openFirstFilteredFile(): void {
    const firstFile = listedFiles[0];

    if (firstFile) {
      selectPath(firstFile.path);
      fileFilterInputRef.current?.blur();
    }
  }

  // Keyboard navigation steps through the filtered rows while a filter is on.
  function selectRelativeFile(offset: 1 | -1): void {
    if (navigationFiles.length === 0) {
      return;
    }

    const selectedIndex = selectedFile
      ? navigationFiles.findIndex((file) => file.path === selectedFile.path)
      : -1;
    const nextIndex =
      selectedIndex === -1
        ? offset > 0
          ? 0
          : navigationFiles.length - 1
        : clampIndex(selectedIndex + offset, navigationFiles.length);
    const nextFile = navigationFiles[nextIndex];

    if (nextFile) {
      selectPath(nextFile.path);
    }
  }

  async function markSelectedReviewed(): Promise<void> {
    if (
      !workspace ||
      !selectedFile ||
      selectedFile.reviewed ||
      !selectedFile.diffLoaded
    ) {
      return;
    }

    const optimisticFile = selectedFile;
    const actionId = nextReviewNavigationPerformanceIdRef.current + 1;
    const startedAt = performance.now();
    const optimisticWorkspace = {
      ...workspace,
      files: workspace.files.map((file) =>
        file.path === optimisticFile.path
          ? { ...file, invalidated: false, reviewed: true }
          : file
      )
    };
    const optimisticNextPath =
      nextPendingPath(
        optimisticWorkspace,
        optimisticFile.path,
        navigationFilterQuery,
        navigationReviewFilter
      ) ?? visiblePathOrFirst(optimisticWorkspace, optimisticFile.path);

    nextReviewNavigationPerformanceIdRef.current = actionId;
    reviewNavigationPerformanceRef.current = {
      diffLoadedLogged: false,
      fromPath: optimisticFile.path,
      id: actionId,
      renderReadyLogged: false,
      startedAt,
      toPath: optimisticNextPath
    };
    setError(undefined);
    invalidatePendingSilentWorkspaceRefreshes();
    const markApplyVersion = workspaceApplyVersionRef.current;
    setWorkspace(optimisticWorkspace);
    workspaceRef.current = optimisticWorkspace;
    workspaceCacheRef.current.set(optimisticWorkspace.project.id, {
      branchRefs,
      recentCommits,
      projectSettings,
      workspace: optimisticWorkspace
    });
    logRendererPerformance("review.mark.optimistic_advance", {
      actionId,
      elapsedMs: elapsedSince(startedAt),
      fromPath: optimisticFile.path,
      toPath: optimisticNextPath
    });

    if (
      optimisticNextPath &&
      !isFileDiffLoaded(optimisticWorkspace, optimisticNextPath)
    ) {
      try {
        await loadFileDiffIntoWorkspace({
          filePath: optimisticNextPath,
          projectId: optimisticWorkspace.project.id,
          reviewTargetId: optimisticWorkspace.reviewTarget.id,
          showDelayedLoader: false
        });
      } catch (caughtError) {
        setError(errorMessage(caughtError));
      }
    }

    if (workspaceApplyVersionRef.current !== markApplyVersion) {
      return;
    }

    if (selectedPathRef.current === optimisticFile.path) {
      selectPath(optimisticNextPath);
    }

    await new Promise<void>((resolve) => {
      window.requestAnimationFrame(() => {
        resolve();
      });
    });

    try {
      const result = await window.difftray.markFileReviewed({
        displayedDiffHash: optimisticFile.diffHash,
        path: optimisticFile.path,
        projectId: workspace.project.id,
        reviewTargetId: workspace.reviewTarget.id
      });
      const nextWorkspace = carryLoadedDiffsForward(
        workspaceRef.current,
        result.workspace
      );
      const userSelectedPath = selectedPathRef.current;
      const nextPath =
        userSelectedPath === optimisticFile.path
          ? (nextPendingPath(
              nextWorkspace,
              optimisticFile.path,
              navigationFilterQuery,
              navigationReviewFilter
            ) ?? visiblePathOrFirst(nextWorkspace, optimisticFile.path))
          : visiblePathOrFirst(nextWorkspace, userSelectedPath);

      logRendererPerformance("review.mark.ipc_result", {
        actionId,
        elapsedMs: elapsedSince(startedAt),
        fromPath: optimisticFile.path,
        status: result.status,
        toPath: nextPath
      });
      if (workspaceApplyVersionRef.current !== markApplyVersion) {
        return;
      }

      setWorkspace(nextWorkspace);
      workspaceRef.current = nextWorkspace;
      selectPath(nextPath);
      updateRecentProjectReviewSummary(
        nextWorkspace.project.id,
        projectReviewSummary(nextWorkspace)
      );
      workspaceCacheRef.current.set(nextWorkspace.project.id, {
        branchRefs,
        recentCommits,
        projectSettings,
        workspace: nextWorkspace
      });

      if (result.status === "rejected") {
        setError(
          result.reason === "stale_diff"
            ? "The diff changed before it could be marked reviewed."
            : "The selected file is no longer present in this review."
        );
      }
    } catch (caughtError) {
      if (workspaceApplyVersionRef.current !== markApplyVersion) {
        return;
      }

      setError(errorMessage(caughtError));
      await refreshWorkspace();
    }
  }

  async function unmarkSelectedReviewed(): Promise<void> {
    if (!workspace || selectedFile?.reviewed !== true || !selectedFile.diffLoaded) {
      return;
    }

    const optimisticFile = selectedFile;
    const optimisticWorkspace = {
      ...workspace,
      files: workspace.files.map((file) =>
        file.path === optimisticFile.path
          ? { ...file, invalidated: false, reviewed: false }
          : file
      )
    };

    setError(undefined);
    invalidatePendingSilentWorkspaceRefreshes();
    const unmarkApplyVersion = workspaceApplyVersionRef.current;
    setWorkspace(optimisticWorkspace);
    workspaceRef.current = optimisticWorkspace;

    try {
      const result = await window.difftray.unmarkFileReviewed({
        displayedDiffHash: optimisticFile.diffHash,
        path: optimisticFile.path,
        projectId: workspace.project.id,
        reviewTargetId: workspace.reviewTarget.id
      });

      const nextWorkspace = carryLoadedDiffsForward(
        optimisticWorkspace,
        result.workspace
      );
      const userSelectedPath = selectedPathRef.current;
      const nextPath =
        userSelectedPath === optimisticFile.path
          ? visiblePathOrFirst(nextWorkspace, optimisticFile.path)
          : visiblePathOrFirst(nextWorkspace, userSelectedPath);

      if (workspaceApplyVersionRef.current !== unmarkApplyVersion) {
        return;
      }

      setWorkspace(nextWorkspace);
      workspaceRef.current = nextWorkspace;
      selectPath(nextPath);
      updateRecentProjectReviewSummary(
        nextWorkspace.project.id,
        projectReviewSummary(nextWorkspace)
      );
      workspaceCacheRef.current.set(nextWorkspace.project.id, {
        branchRefs,
        recentCommits,
        projectSettings,
        workspace: nextWorkspace
      });

      if (result.status === "rejected") {
        setError(
          result.reason === "stale_diff"
            ? "The diff changed before it could be unmarked."
            : "The selected file is no longer present in this review."
        );
      }
    } catch (caughtError) {
      if (workspaceApplyVersionRef.current !== unmarkApplyVersion) {
        return;
      }

      setError(errorMessage(caughtError));
      await refreshWorkspace();
    }
  }

  async function toggleSelectedReviewed(): Promise<void> {
    if (selectedFile?.reviewed) {
      await unmarkSelectedReviewed();
    } else {
      await markSelectedReviewed();
    }
  }

  async function openFileInEditor(path = selectedFile?.path): Promise<void> {
    if (!workspace || !path) {
      return;
    }

    const request = {
      id: ++selectedFileActionRequestRef.current,
      path,
      projectId: workspace.project.id
    };
    setError(undefined);

    try {
      const result = await window.difftray.openFileInEditor({
        path: request.path,
        projectId: request.projectId
      });

      if (!isCurrentSelectedFileActionRequest(request)) {
        return;
      }

      if (result.status === "rejected") {
        setError(
          result.reason === "file_missing"
            ? "The selected file cannot be opened from the current working tree."
            : "The selected file could not be opened in the configured editor."
        );
      }
    } catch (caughtError) {
      if (isCurrentSelectedFileActionRequest(request)) {
        setError(errorMessage(caughtError));
      }
    }
  }

  async function showFileInFinder(path = selectedFile?.path): Promise<void> {
    if (!workspace || !path) {
      return;
    }

    const request = {
      id: ++selectedFileActionRequestRef.current,
      path,
      projectId: workspace.project.id
    };
    setError(undefined);

    try {
      const result = await window.difftray.showFileInFinder({
        path: request.path,
        projectId: request.projectId
      });

      if (!isCurrentSelectedFileActionRequest(request)) {
        return;
      }

      if (result.status === "rejected") {
        setError("The selected file cannot be shown from the current working tree.");
      }
    } catch (caughtError) {
      if (isCurrentSelectedFileActionRequest(request)) {
        setError(errorMessage(caughtError));
      }
    }
  }

  function isCurrentSelectedFileActionRequest(request: {
    readonly id: number;
    readonly path: string;
    readonly projectId: string;
  }): boolean {
    return isSelectedFileActionRequestCurrent(request, {
      activePath: selectedFilePathRef.current,
      activeProjectId: activeProjectIdRef.current,
      latestRequestId: selectedFileActionRequestRef.current
    });
  }

  function applyWorkspaceComments(
    completion: WorkspaceScopedCompletion,
    updateComments: (
      comments: readonly ReviewCommentView[]
    ) => readonly ReviewCommentView[]
  ): void {
    const currentWorkspace = workspaceRef.current;

    if (
      !currentWorkspace ||
      !isWorkspaceScopedCompletionCurrent(completion, {
        applyVersion: workspaceApplyVersionRef.current,
        projectId: currentWorkspace.project.id
      })
    ) {
      return;
    }

    const nextWorkspace = {
      ...currentWorkspace,
      comments: sortReviewComments(updateComments(currentWorkspace.comments))
    };

    workspaceCacheRef.current.set(nextWorkspace.project.id, {
      branchRefs,
      recentCommits,
      projectSettings,
      workspace: nextWorkspace
    });
    workspaceRef.current = nextWorkspace;
    setWorkspace(nextWorkspace);
  }

  /**
   * A reload of the same project landed while a save was in flight. The save
   * succeeded, so finish it and reload again to show it instead of dropping it.
   * This uses the regular load (silent refreshes are skipped by later state changes)
   * with the current selection, and defers to any load already running.
   */
  function refreshAfterSupersededSave(completion: WorkspaceScopedCompletion): boolean {
    const outcome = workspaceCompletionOutcome(completion, {
      applyVersion: workspaceApplyVersionRef.current,
      projectId: workspaceRef.current?.project.id
    });

    if (outcome !== "refresh") {
      return false;
    }

    if (loadStateRef.current !== "loading") {
      const projectId = completion.projectId;
      void runWorkspaceLoad(
        () => window.difftray.loadProject(projectId),
        selectedPathRef.current,
        {
          detail: workspaceRef.current?.project.name ?? "",
          title: "Refreshing repository"
        },
        undefined,
        0,
        projectId
      );
    }
    return true;
  }

  function clearSavedFileCommentDraft(saved: {
    readonly diffHash: string;
    readonly path: string;
  }): void {
    setFileCommentDraft((current) =>
      current?.path === saved.path && current.diffHash === saved.diffHash
        ? undefined
        : current
    );
  }

  function applyWorkspaceFileComments(
    completion: WorkspaceScopedCompletion,
    updateFileComments: (
      fileComments: readonly ReviewFileCommentView[]
    ) => readonly ReviewFileCommentView[]
  ): void {
    applyWorkspacePatch(completion, (currentWorkspace) => ({
      fileComments: sortReviewFileComments(
        updateFileComments(currentWorkspace.fileComments ?? [])
      )
    }));
  }

  function applyWorkspaceReviewNote(
    completion: WorkspaceScopedCompletion,
    reviewNote: ReviewNoteView | null
  ): void {
    applyWorkspacePatch(completion, () => ({ reviewNote }));
  }

  function applyWorkspacePatch(
    completion: WorkspaceScopedCompletion,
    patch: (workspace: ReviewWorkspaceView) => Partial<ReviewWorkspaceView>
  ): void {
    const currentWorkspace = workspaceRef.current;

    if (
      !currentWorkspace ||
      !isWorkspaceScopedCompletionCurrent(completion, {
        applyVersion: workspaceApplyVersionRef.current,
        projectId: currentWorkspace.project.id
      })
    ) {
      return;
    }

    const nextWorkspace = { ...currentWorkspace, ...patch(currentWorkspace) };

    workspaceCacheRef.current.set(nextWorkspace.project.id, {
      branchRefs,
      recentCommits,
      projectSettings,
      workspace: nextWorkspace
    });
    workspaceRef.current = nextWorkspace;
    setWorkspace(nextWorkspace);
  }

  async function runFileCommentAction(
    action: (completion: WorkspaceScopedCompletion) => Promise<boolean>
  ): Promise<boolean> {
    const commentWorkspace = workspaceRef.current;

    if (!commentWorkspace || fileCommentPending) {
      return false;
    }

    const completion = captureWorkspaceScopedCompletion(commentWorkspace.project.id);

    setError(undefined);
    setFileCommentPending(true);

    try {
      return await action(completion);
    } catch (caughtError) {
      if (canApplyWorkspaceScopedCompletion(completion)) {
        setError(errorMessage(caughtError));
      }
      return false;
    } finally {
      setFileCommentPending(false);
    }
  }

  async function saveFileCommentDraft(): Promise<boolean> {
    if (sinceReviewView === "since") {
      return false;
    }
    const commentWorkspace = workspaceRef.current;
    const draft = fileCommentDraft;
    const body = draft?.body.trim() ?? "";

    if (!commentWorkspace || !draft || body.length === 0) {
      return false;
    }

    return runFileCommentAction(async (completion) => {
      const result = await window.difftray.createReviewFileComment({
        body,
        displayedDiffHash: draft.diffHash,
        path: draft.path,
        projectId: commentWorkspace.project.id,
        reviewTargetId: commentWorkspace.reviewTarget.id
      });

      if (!canApplyWorkspaceScopedCompletion(completion)) {
        if (result.status === "created" && refreshAfterSupersededSave(completion)) {
          clearSavedFileCommentDraft(draft);
          return true;
        }
        return false;
      }

      if (result.status === "rejected") {
        setError(
          result.reason === "stale_diff"
            ? "The diff changed before the comment could be saved."
            : "The selected file is no longer present in this review."
        );
        await refreshWorkspace();
        return false;
      }

      applyWorkspaceFileComments(completion, (fileComments) => [
        ...fileComments,
        result.fileComment
      ]);
      clearSavedFileCommentDraft(draft);
      return true;
    });
  }

  async function updateFileComment(commentId: string, body: string): Promise<boolean> {
    const trimmedBody = body.trim();

    if (trimmedBody.length === 0) {
      return false;
    }

    return runFileCommentAction(async (completion) => {
      const result = await window.difftray.updateReviewFileComment({
        body: trimmedBody,
        id: commentId
      });

      if (!canApplyWorkspaceScopedCompletion(completion)) {
        return result.status === "updated" && refreshAfterSupersededSave(completion);
      }

      if (result.status === "rejected") {
        applyWorkspaceFileComments(completion, (fileComments) =>
          fileComments.filter((comment) => comment.id !== commentId)
        );
        setError("That review comment is no longer present.");
        return true;
      }

      applyWorkspaceFileComments(completion, (fileComments) =>
        fileComments.map((comment) =>
          comment.id === result.fileComment.id ? result.fileComment : comment
        )
      );
      return true;
    });
  }

  async function deleteFileComment(commentId: string): Promise<void> {
    await runFileCommentAction(async (completion) => {
      const result = await window.difftray.deleteReviewFileComment({ id: commentId });

      if (!canApplyWorkspaceScopedCompletion(completion)) {
        return refreshAfterSupersededSave(completion);
      }

      if (result.status === "rejected") {
        setError("That review comment is no longer present.");
      }

      applyWorkspaceFileComments(completion, (fileComments) =>
        fileComments.filter((comment) => comment.id !== commentId)
      );
      return true;
    });
  }

  async function runReviewNoteAction(
    action: (
      noteWorkspace: ReviewWorkspaceView,
      completion: WorkspaceScopedCompletion
    ) => Promise<void>
  ): Promise<void> {
    const noteWorkspace = workspaceRef.current;

    if (!noteWorkspace || reviewNotePending) {
      return;
    }

    const completion = captureWorkspaceScopedCompletion(noteWorkspace.project.id);

    setError(undefined);
    setReviewNotePending(true);

    try {
      await action(noteWorkspace, completion);
    } catch (caughtError) {
      if (canApplyWorkspaceScopedCompletion(completion)) {
        setError(errorMessage(caughtError));
      }
    } finally {
      setReviewNotePending(false);
    }
  }

  async function handleReviewNoteRejection(
    reason: "note_missing" | "stale_diff"
  ): Promise<void> {
    setError(
      reason === "stale_diff"
        ? "The diff changed before the review notes could be saved."
        : "Those review notes are no longer present."
    );
    await refreshWorkspace();
  }

  async function saveReviewNote(body: string): Promise<void> {
    const trimmedBody = body.trim();

    if (trimmedBody.length === 0) {
      return;
    }

    await runReviewNoteAction(async (noteWorkspace, completion) => {
      const result = await window.difftray.saveReviewNote({
        body: trimmedBody,
        projectId: noteWorkspace.project.id,
        reviewTargetId: noteWorkspace.reviewTarget.id
      });

      if (!canApplyWorkspaceScopedCompletion(completion)) {
        if (result.status === "saved" && refreshAfterSupersededSave(completion)) {
          setReviewNoteEditing(false);
        }
        return;
      }

      if (result.status === "rejected") {
        await handleReviewNoteRejection(result.reason);
        return;
      }

      applyWorkspaceReviewNote(completion, result.reviewNote);
      setReviewNoteEditing(false);
    });
  }

  async function setReviewNoteDismissed(dismissed: boolean): Promise<void> {
    await runReviewNoteAction(async (noteWorkspace, completion) => {
      const result = await window.difftray.setReviewNoteDismissed({
        dismissed,
        projectId: noteWorkspace.project.id,
        reviewTargetId: noteWorkspace.reviewTarget.id
      });

      if (!canApplyWorkspaceScopedCompletion(completion)) {
        refreshAfterSupersededSave(completion);
        return;
      }

      if (result.status === "rejected") {
        await handleReviewNoteRejection(result.reason);
        return;
      }

      applyWorkspaceReviewNote(completion, result.reviewNote);
    });
  }

  async function deleteReviewNote(): Promise<void> {
    await runReviewNoteAction(async (noteWorkspace, completion) => {
      const result = await window.difftray.deleteReviewNote({
        projectId: noteWorkspace.project.id,
        reviewTargetId: noteWorkspace.reviewTarget.id
      });

      if (!canApplyWorkspaceScopedCompletion(completion)) {
        refreshAfterSupersededSave(completion);
        return;
      }

      if (result.status === "rejected") {
        await handleReviewNoteRejection(result.reason);
        return;
      }

      applyWorkspaceReviewNote(completion, null);
    });
  }

  function startComment(selection: CommentSelection): void {
    if (
      sinceReviewView === "since" ||
      !selectedFile?.diffLoaded ||
      commentSavePendingRef.current
    ) {
      return;
    }

    setCommentDraft((draft) =>
      updateCommentDraftSelection(
        draft,
        {
          path: selectedFile.path,
          diffHash: selectedFile.diffHash
        },
        selection
      )
    );
  }

  async function runWithCommentSavePending(
    pending: CommentSavePending,
    completion: WorkspaceScopedCompletion,
    action: () => Promise<boolean>
  ): Promise<boolean> {
    if (commentSavePendingRef.current) {
      return false;
    }

    commentSavePendingRef.current = pending;
    setCommentSavePending(pending);

    const loaderTimerId = window.setTimeout(() => {
      if (
        canApplyWorkspaceScopedCompletion(completion) &&
        sameCommentSavePending(commentSavePendingRef.current, pending)
      ) {
        visibleCommentSavePendingRef.current = pending;
        setVisibleCommentSavePending(pending);
      }
    }, delayedCommentSaveIndicatorMs);

    try {
      return await action();
    } finally {
      window.clearTimeout(loaderTimerId);

      if (sameCommentSavePending(commentSavePendingRef.current, pending)) {
        commentSavePendingRef.current = undefined;
        setCommentSavePending(undefined);
      }

      if (sameCommentSavePending(visibleCommentSavePendingRef.current, pending)) {
        visibleCommentSavePendingRef.current = undefined;
        setVisibleCommentSavePending(undefined);
      }
    }
  }

  async function saveCommentDraft(): Promise<boolean> {
    if (!workspace || !selectedFile || !commentDraft) {
      return false;
    }

    const body = commentDraft.body.trim();

    if (body.length === 0) {
      return false;
    }

    const commentWorkspace = workspace;
    const completion = captureWorkspaceScopedCompletion(commentWorkspace.project.id);

    setError(undefined);

    return runWithCommentSavePending(
      {
        diffHash: commentDraft.diffHash,
        kind: "draft",
        lineEnd: commentDraft.lineEnd,
        lineStart: commentDraft.lineStart,
        path: commentDraft.path,
        side: commentDraft.side
      },
      completion,
      async () => {
        try {
          const result = await window.difftray.createReviewComment({
            body,
            displayedDiffHash: selectedFile.diffHash,
            lineEnd: commentDraft.lineEnd,
            lineStart: commentDraft.lineStart,
            path: selectedFile.path,
            projectId: commentWorkspace.project.id,
            reviewTargetId: commentWorkspace.reviewTarget.id,
            side: commentDraft.side
          });

          if (!canApplyWorkspaceScopedCompletion(completion)) {
            if (result.status === "created" && refreshAfterSupersededSave(completion)) {
              setCommentDraft(undefined);
              return true;
            }
            return false;
          }

          if (result.status === "rejected") {
            setError(
              result.reason === "stale_diff"
                ? "The diff changed before the comment could be saved."
                : "The selected file is no longer present in this review."
            );
            await refreshWorkspace();
            return false;
          }

          applyWorkspaceComments(completion, (comments) => [...comments, result.comment]);
          setCommentDraft(undefined);
          return true;
        } catch (caughtError) {
          if (canApplyWorkspaceScopedCompletion(completion)) {
            setError(errorMessage(caughtError));
          }
          return false;
        }
      }
    );
  }

  async function updateComment(commentId: string, body: string): Promise<boolean> {
    const trimmedBody = body.trim();

    if (trimmedBody.length === 0) {
      return false;
    }

    const commentWorkspace = workspaceRef.current;

    if (!commentWorkspace) {
      return false;
    }

    const completion = captureWorkspaceScopedCompletion(commentWorkspace.project.id);

    setError(undefined);

    return runWithCommentSavePending(
      {
        commentId,
        kind: "update"
      },
      completion,
      async () => {
        try {
          const result = await window.difftray.updateReviewComment({
            body: trimmedBody,
            id: commentId
          });

          if (!canApplyWorkspaceScopedCompletion(completion)) {
            return result.status === "updated" && refreshAfterSupersededSave(completion);
          }

          if (result.status === "rejected") {
            applyWorkspaceComments(completion, (comments) =>
              comments.filter((comment) => comment.id !== commentId)
            );
            setError("That review comment is no longer present.");
            return false;
          }

          applyWorkspaceComments(completion, (comments) =>
            comments.map((comment) =>
              comment.id === result.comment.id ? result.comment : comment
            )
          );
          return true;
        } catch (caughtError) {
          if (canApplyWorkspaceScopedCompletion(completion)) {
            setError(errorMessage(caughtError));
          }
          return false;
        }
      }
    );
  }

  async function installDownloadedUpdate(): Promise<void> {
    try {
      await window.difftray.installAndRelaunch();
    } catch (caughtError) {
      setError(errorMessage(caughtError));
    }
  }

  async function checkForUpdates(): Promise<void> {
    setError(undefined);

    try {
      const phase = await window.difftray.checkForUpdates();

      setUpdatePhase(phase);

      if (phase.kind === "idle") {
        setCommentToast("Difftray is up to date");
      } else if (phase.kind === "error") {
        setError(phase.message);
      }
    } catch (caughtError) {
      setError(errorMessage(caughtError));
    }
  }

  async function deleteComment(commentId: string): Promise<void> {
    const commentWorkspace = workspaceRef.current;

    if (!commentWorkspace) {
      return;
    }

    const completion = captureWorkspaceScopedCompletion(commentWorkspace.project.id);

    setError(undefined);

    try {
      const result = await window.difftray.deleteReviewComment({ id: commentId });

      if (!canApplyWorkspaceScopedCompletion(completion)) {
        refreshAfterSupersededSave(completion);
        return;
      }

      if (result.status === "rejected") {
        setError("That review comment is no longer present.");
      }

      applyWorkspaceComments(completion, (comments) =>
        comments.filter((comment) => comment.id !== commentId)
      );
    } catch (caughtError) {
      if (canApplyWorkspaceScopedCompletion(completion)) {
        setError(errorMessage(caughtError));
      }
    }
  }

  async function copyReviewCommentsReport(): Promise<void> {
    if (
      !workspace ||
      reportItemCount(workspace) === 0 ||
      commentReportCopyPendingRef.current
    ) {
      return;
    }

    const reportWorkspace = workspace;
    const completion = captureWorkspaceScopedCompletion(reportWorkspace.project.id);

    setError(undefined);
    commentReportCopyPendingRef.current = true;
    setCommentReportCopyPending(true);

    try {
      const result = await window.difftray.copyReviewCommentsReport({
        ...copyReportExpectation(reportWorkspace),
        projectId: reportWorkspace.project.id,
        reviewTargetId: reportWorkspace.reviewTarget.id
      });

      if (!canApplyWorkspaceScopedCompletion(completion)) {
        return;
      }

      if (result.status === "rejected") {
        setError("The diff changed before the comment report could be copied.");
        await refreshWorkspace();
        return;
      }

      setCommentToast(copyReportToast(result));
    } catch (caughtError) {
      if (canApplyWorkspaceScopedCompletion(completion)) {
        setError(errorMessage(caughtError));
      }
    } finally {
      commentReportCopyPendingRef.current = false;
      setCommentReportCopyPending(false);
    }
  }

  function startResize(event: React.PointerEvent<HTMLDivElement>): void {
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStartRef.current = { startWidth: fileListWidth, x: event.clientX };
  }

  function updateResize(event: React.PointerEvent<HTMLDivElement>): void {
    if (!resizeStartRef.current) {
      return;
    }

    setFileListWidth(
      clampNumber(
        resizeStartRef.current.startWidth + event.clientX - resizeStartRef.current.x,
        220,
        540
      )
    );
  }

  function endResize(): void {
    if (!resizeStartRef.current) {
      return;
    }

    resizeStartRef.current = null;
    void persistProjectSettings({ fileListWidth });
  }

  applicationCommandHandlerRef.current = handleApplicationCommand;
  projectClosedHandlerRef.current = handleProjectClosed;
  projectsOpenedHandlerRef.current = handleProjectsOpened;
  worktreeLabelsChangedHandlerRef.current = () => {
    void refreshWorktreeLabels().catch(() => undefined);
  };

  return (
    <main className={styles.windowShell}>
      <div className={styles.titlebarDragArea}>
        {activeProject ? (
          <div className={styles.titlebarProjectName}>
            {projectIdentityLabel(activeProject)}
          </div>
        ) : null}
      </div>

      {workspace && activeProject ? (
        <ProjectTabBar
          activeProjectId={activeProject.id}
          {...(activeProjectHasWorktreeSiblings === undefined
            ? {}
            : { activeProjectHasWorktreeSiblings })}
          {...(activeReviewSummary ? { activeReviewSummary } : {})}
          disabled={loadState === "loading"}
          {...(loadState === "loading" ? { loadingStatus: loadStatus } : {})}
          tabDragCancelKey={tabDragCancelKey}
          onOpenProject={() => {
            void openRepositoryPicker();
          }}
          onCloseProject={(projectId) => {
            void closeProject(projectId);
          }}
          onEditProjectLabel={(project) => {
            void openProjectLabelEditor(project);
          }}
          onResetProjectLabel={(project) => {
            void resetProjectLabel(project);
          }}
          onCopyProjectPath={(projectId) => {
            setError(undefined);
            void window.difftray
              .copyProjectPath(projectId)
              .catch((caughtError: unknown) => setError(errorMessage(caughtError)));
          }}
          onForgetActiveProject={() => {
            void forgetRepository(workspace.project);
          }}
          onOpenActiveProjectInFinder={() => {
            openActiveProjectInFinder();
          }}
          onOpenActiveProjectWorktrees={() => {
            void openWorktreePicker(activeProject);
          }}
          onRefreshActiveProject={() => {
            void refreshWorkspace();
          }}
          onReorderProjects={(nextProjects) => {
            setRecentProjects(nextProjects);
          }}
          onCommitProjectOrder={({ nextProjects, rollbackProjects }) => {
            const reorderUpdate = prepareProjectTabReorderUpdate(
              rollbackProjects,
              nextProjects
            );

            if (!reorderUpdate) {
              return;
            }

            setRecentProjects(reorderUpdate.nextProjects);
            projectTabOrderSaveQueueRef.current.enqueue({
              onFailure: (caughtError: unknown) => {
                setRecentProjects((currentProjects) =>
                  reconcileProjectTabOrderRollback(
                    currentProjects,
                    reorderUpdate.rollbackProjects
                  )
                );
                setError(errorMessage(caughtError));
                setTabDragCancelKey((key) => key + 1);
              },
              projectIds: reorderUpdate.nextProjects.map((project) => project.id),
              save: (projectIds) => window.difftray.saveProjectTabOrder(projectIds)
            });
          }}
          onSelectProject={(projectId) => {
            void loadProject(projectId);
          }}
          projects={recentProjects}
          summaryLoadingProjectIds={tabSummaryLoadingProjectIds}
        />
      ) : null}

      {error ? (
        <div className={styles.errorBanner} role="status">
          <span className={styles.errorBannerMessage}>{error}</span>
          <button
            type="button"
            className={styles.errorBannerClose}
            aria-label="Dismiss error"
            onClick={() => {
              setError(undefined);
            }}
          >
            <X size={14} strokeWidth={1.4} aria-hidden />
          </button>
        </div>
      ) : null}

      {updatePhase.kind === "downloaded" ? (
        <UpdateRestartBanner
          onRestart={() => {
            void installDownloadedUpdate();
          }}
          version={updatePhase.version}
        />
      ) : null}

      {workspace ? (
        <section className={styles.workspaceBody} aria-label="Review workspace">
          {showActiveWorkspaceLoading ? <TabLoadBanner status={loadStatus} /> : null}
          <section className={styles.mainLayout} aria-busy={showActiveWorkspaceLoading}>
            {fileListCollapsed ? (
              <CollapsedRail
                disabled={showActiveWorkspaceLoading}
                files={visibleFiles}
                onExpand={toggleFileListCollapsed}
                onSelect={selectPath}
                progress={workspace.progress}
                selectedPath={selectedFile?.path}
              />
            ) : (
              <nav
                className={styles.filePane}
                style={{ width: `${String(fileListWidth)}px` }}
                aria-label="Changed files"
              >
                <FileListHeader
                  attentionCount={attentionFiles.length}
                  baseRefDraft={baseRefDraft}
                  branchRefs={branchRefs}
                  commitRefDraft={commitRefDraft}
                  disabled={loadState === "loading"}
                  files={visibleFiles}
                  onBaseRefDraftChange={setBaseRefDraft}
                  onCommitRefDraftChange={setCommitRefDraft}
                  onCollapse={toggleFileListCollapsed}
                  onUseBranchDiff={(baseRefName) => {
                    void setProjectDiffTarget("branch", baseRefName);
                  }}
                  onUseCommitDiff={(commitRef) => {
                    void setProjectDiffTarget("commit", commitRef);
                  }}
                  onUseWorkingTreeDiff={() => {
                    void setProjectDiffTarget("working_tree");
                  }}
                  onRefresh={() => {
                    void refreshWorkspace();
                  }}
                  progress={workspace.progress}
                  recentCommits={recentCommits}
                  reviewTarget={workspace.reviewTarget}
                />
                <ReviewNotesPanel
                  editing={reviewNoteEditing}
                  note={workspace.reviewNote ?? null}
                  onCancelEdit={() => {
                    setReviewNoteEditing(false);
                  }}
                  onDelete={() => {
                    void deleteReviewNote();
                  }}
                  onSave={(body) => {
                    void saveReviewNote(body);
                  }}
                  onSetDismissed={(dismissed) => {
                    void setReviewNoteDismissed(dismissed);
                  }}
                  onStartEdit={() => {
                    setReviewNoteEditing(true);
                  }}
                  pending={reviewNotePending || loadState === "loading"}
                />
                <FileFilterField
                  filtering={fileFilterActive}
                  inputRef={fileFilterInputRef}
                  matchCount={listedFiles.length}
                  onQueryChange={setFileFilterQuery}
                  onReviewChange={setFileReviewFilter}
                  onSubmit={openFirstFilteredFile}
                  query={fileFilterQuery}
                  review={fileReviewFilter}
                  totalCount={visibleFiles.length}
                />
                {listedFiles.length === 0 && fileFilterActive ? (
                  <FileFilterEmpty
                    onClear={clearFileFilter}
                    query={fileFilterQuery}
                    review={fileReviewFilter}
                  />
                ) : (
                  <FileList
                    commentCountByPath={commentCountByPath}
                    files={listedFiles}
                    onOpenInEditor={(path) => {
                      void openFileInEditor(path);
                    }}
                    onSelect={selectPath}
                    onShowInFinder={(path) => {
                      void showFileInFinder(path);
                    }}
                    projectId={workspace.project.id}
                    selectedPath={selectedFile?.path}
                  />
                )}
                <div className={styles.fileFooter}>
                  <span>
                    <kbd>↑</kbd> <kbd>↓</kbd> navigate
                  </span>
                  <span>
                    <kbd>R</kbd> review
                  </span>
                </div>
                <div
                  aria-label="Resize file list"
                  className={styles.resizeHandle}
                  onPointerDown={startResize}
                  onPointerMove={updateResize}
                  onPointerUp={endResize}
                  role="separator"
                />
              </nav>
            )}

            <article
              className={styles.diffPane}
              aria-label="Diff preview"
              data-loading={showActiveWorkspaceLoading ? true : undefined}
            >
              {selectedFile ? (
                <>
                  <DiffToolbar
                    commentCount={
                      anchoredSelectedComments.length +
                      anchoredSelectedFileComments.length
                    }
                    outdatedCommentCount={
                      outdatedSelectedComments.length +
                      outdatedSelectedFileComments.length
                    }
                    copyDisabled={loadState === "loading" || commentReportCopyPending}
                    copyPending={commentReportCopyPending}
                    diffMode={diffMode}
                    diffSideFocus={selectedDiffSideFocus}
                    disabled={loadState === "loading" || !selectedFile.diffLoaded}
                    file={selectedFile}
                    onCopyCommentsReport={() => {
                      void copyReviewCommentsReport();
                    }}
                    onDiffSideFocusChange={setDiffSideFocus}
                    onToggleReviewed={() => {
                      void toggleSelectedReviewed();
                    }}
                    onOpenEditor={() => {
                      void openFileInEditor();
                    }}
                    onStartFileComment={() => {
                      if (sinceReviewView === "since") {
                        return;
                      }
                      setFileCommentDraft((draft) =>
                        draft?.path === selectedFile.path &&
                        draft.diffHash === selectedFile.diffHash
                          ? draft
                          : {
                              body: "",
                              diffHash: selectedFile.diffHash,
                              path: selectedFile.path
                            }
                      );
                    }}
                    onToggleViewMode={toggleSelectedViewMode}
                    refName={diffTargetLabel(workspace.reviewTarget)}
                    renderedViewAvailable={selectedRenderedSource !== null}
                    reportCommentCount={reportItemCount(workspace)}
                    {...(sinceReviewView ? { sinceReviewView } : {})}
                    viewMode={selectedViewMode}
                  />
                  {sinceReviewView ? (
                    <SinceReviewBar
                      disabled={loadState === "loading" || !selectedFile.diffLoaded}
                      {...(sinceNotice ? { notice: sinceNotice } : {})}
                      onViewChange={(view) => {
                        void persistAppSettings({ showSinceReview: view === "since" });
                      }}
                      view={sinceReviewView}
                    />
                  ) : null}
                  {sinceReviewView === "since" ? null : (
                    <>
                      <OutdatedComments
                        comments={outdatedSelectedComments}
                        fileComments={outdatedSelectedFileComments}
                        key={`outdated:${selectedFile.path}:${selectedFile.diffHash}`}
                        onDelete={(kind, commentId) => {
                          if (kind === "file_comment") {
                            void deleteFileComment(commentId);
                          } else {
                            void deleteComment(commentId);
                          }
                        }}
                      />
                      <FileCommentStack
                        comments={anchoredSelectedFileComments}
                        draft={
                          fileCommentDraft?.path === selectedFile.path &&
                          fileCommentDraft.diffHash === selectedFile.diffHash
                            ? fileCommentDraft
                            : undefined
                        }
                        key={`${selectedFile.path}:${selectedFile.diffHash}`}
                        onCancelDraft={() => {
                          setFileCommentDraft(undefined);
                        }}
                        onDelete={(commentId) => {
                          void deleteFileComment(commentId);
                        }}
                        onDraftBodyChange={(body) => {
                          setFileCommentDraft((draft) =>
                            draft ? { ...draft, body } : draft
                          );
                        }}
                        onSaveDraft={() => {
                          void saveFileCommentDraft();
                        }}
                        onUpdate={updateFileComment}
                        pending={fileCommentPending}
                      />
                    </>
                  )}
                  {sinceLoading ? (
                    <DiffLoadingState filePath={selectedFile.path} status="deferred" />
                  ) : sinceDiff ? (
                    <DiffSurface
                      commentDraft={undefined}
                      commentEdits={commentEdits}
                      comments={[]}
                      diffHash={sinceDiff.diffHash}
                      diffMode={diffMode}
                      diffSideFocus={selectedDiffSideFocus}
                      filePath={selectedFile.path}
                      ignoreWhitespace={appSettings.hideWhitespaceOnlyChanges}
                      key={`${selectedDiffScrollKey ?? selectedFile.diffHash}:since`}
                      newText={sinceDiff.newText}
                      oldText={sinceDiff.oldText}
                      patch={sinceDiff.patch}
                      pendingCommentSave={commentSavePending}
                      previousPath={undefined}
                      readOnly
                      resolvedTheme={resolvedTheme}
                      status={sinceDiff.status}
                      visiblePendingCommentSave={visibleCommentSavePending}
                      onCancelComment={() => {
                        setCommentDraft(undefined);
                      }}
                      onCommentDraftBodyChange={(body) => {
                        setCommentDraft((draft) => (draft ? { ...draft, body } : draft));
                      }}
                      onDeleteComment={(commentId) => {
                        void deleteComment(commentId);
                      }}
                      onCommentEditChange={updateCommentEdit}
                      onReadOnlyParseFailed={setSinceFailedKey}
                      onRenderModelReady={handleDiffRenderModelReady}
                      onSaveComment={() => {
                        return saveCommentDraft();
                      }}
                      refObject={diffSurfaceRef}
                      onScrollPositionChange={rememberDiffScrollPosition}
                      onStartComment={startComment}
                      onUpdateComment={(commentId, body) => {
                        return updateComment(commentId, body);
                      }}
                      scrollKey={`${selectedDiffScrollKey ?? ""}:since`}
                      scrollPosition={
                        selectedDiffScrollKey
                          ? diffScrollPositionsRef.current.get(
                              `${selectedDiffScrollKey}:since`
                            )
                          : undefined
                      }
                      wrapLines={appSettings.wrapDiffLines}
                    />
                  ) : selectedFile.patch &&
                    selectedViewMode === "rendered" &&
                    selectedRenderedSource !== null ? (
                    <Suspense fallback={null} key={selectedFile.path}>
                      <RenderedPane
                        filePath={selectedFile.path}
                        patch={selectedFile.patch}
                        source={selectedRenderedSource}
                        status={selectedFile.status}
                      />
                    </Suspense>
                  ) : selectedFile.patch ? (
                    <DiffSurface
                      commentDraft={
                        commentDraft?.path === selectedFile.path &&
                        commentDraft.diffHash === selectedFile.diffHash
                          ? commentDraft
                          : undefined
                      }
                      commentEdits={commentEdits}
                      comments={anchoredSelectedComments}
                      diffHash={selectedFile.diffHash}
                      diffMode={diffMode}
                      diffSideFocus={selectedDiffSideFocus}
                      filePath={selectedFile.path}
                      ignoreWhitespace={appSettings.hideWhitespaceOnlyChanges}
                      key={selectedDiffScrollKey ?? selectedFile.diffHash}
                      {...(loadSelectedFileImage
                        ? { loadImage: loadSelectedFileImage }
                        : {})}
                      newText={selectedFile.newText}
                      oldText={selectedFile.oldText}
                      patch={selectedFile.patch}
                      pendingCommentSave={commentSavePending}
                      previousPath={selectedFile.previousPath}
                      resolvedTheme={resolvedTheme}
                      status={selectedFile.status}
                      visiblePendingCommentSave={visibleCommentSavePending}
                      onCancelComment={() => {
                        setCommentDraft(undefined);
                      }}
                      onCommentDraftBodyChange={(body) => {
                        setCommentDraft((draft) => (draft ? { ...draft, body } : draft));
                      }}
                      onCommentEditChange={updateCommentEdit}
                      onDeleteComment={(commentId) => {
                        void deleteComment(commentId);
                      }}
                      onRenderModelReady={handleDiffRenderModelReady}
                      onSaveComment={() => {
                        return saveCommentDraft();
                      }}
                      refObject={diffSurfaceRef}
                      onScrollPositionChange={rememberDiffScrollPosition}
                      onStartComment={startComment}
                      onUpdateComment={(commentId, body) => {
                        return updateComment(commentId, body);
                      }}
                      scrollKey={selectedDiffScrollKey ?? ""}
                      scrollPosition={
                        selectedDiffScrollKey
                          ? diffScrollPositionsRef.current.get(selectedDiffScrollKey)
                          : undefined
                      }
                      wrapLines={appSettings.wrapDiffLines}
                    />
                  ) : (
                    <DiffLoadingState
                      filePath={selectedFile.path}
                      status={
                        visibleLoadingDiffPath === selectedFile.path
                          ? "loading"
                          : loadingDiffPath === selectedFile.path
                            ? "deferred"
                            : "idle"
                      }
                    />
                  )}
                </>
              ) : (
                <div className={styles.noFileState}>No changed files</div>
              )}
            </article>

            <ToastStack>
              {showDriftToast ? (
                <DriftToast
                  files={attentionFiles}
                  onClose={() => {
                    setToastDismissedFor(toastKey);
                  }}
                  onReviewNow={() => {
                    selectPath(attentionFiles[0]?.path);
                    setToastDismissedFor(toastKey);
                  }}
                />
              ) : null}
              {commentToast ? <SimpleToast message={commentToast} /> : null}
            </ToastStack>
          </section>
        </section>
      ) : loadState === "loading" || !hasBootstrapped || recentProjects.length > 0 ? (
        <section className={styles.launchState} aria-label={loadStatus.title}>
          <div className={styles.loadingMark} aria-hidden />
          <div className={styles.loadingTitle}>{loadStatus.title}</div>
          <div className={styles.loadingMeta}>{loadStatus.detail}</div>
          <LoadingProgress status={loadStatus} />
        </section>
      ) : (
        <EmptyState
          disabled={false}
          onOpenProject={() => {
            void openRepositoryPicker();
          }}
          onScanFolder={() => {
            void scanFolderForRepositories({
              addRepositorySearchRoot: window.difftray.addRepositorySearchRoot,
              onError: (caughtError) => setError(errorMessage(caughtError)),
              openRepositoryPicker: (folderPath) => void openRepositoryPicker(folderPath)
            });
          }}
          onSelectProject={(projectId) => {
            void loadProject(projectId);
          }}
          projects={recentProjects}
        />
      )}

      {paletteOpen ? (
        <CommandPalette
          commands={filteredCommands}
          mode={paletteMode}
          onClose={closePalette}
          onQueryChange={setPaletteQuery}
          query={paletteQuery}
          selectedIndex={paletteSelected}
          setSelectedIndex={setPaletteSelected}
          inputRef={paletteInputRef}
        />
      ) : null}

      {externalDropActive ? (
        <div className={styles.repositoryDropOverlay} role="status">
          <strong>Drop repositories to open</strong>
          <span>Folders are validated as local Git repositories</span>
        </div>
      ) : null}

      {repositoryPickerOpen ? (
        <RepositoryPicker
          catalog={repositoryCatalog}
          knownProjects={knownProjects}
          onBrowse={() => {
            closeRepositoryPicker();
            void openProject();
          }}
          onClose={() => {
            closeRepositoryPicker();
          }}
          onSelect={(item) => {
            void selectRepositoryPickerItem(item);
          }}
          onScan={() => {
            closeRepositoryPicker();
            const requestId = repositoryPickerRequestRef.current;
            void addRepositorySearchRootThen(
              window.difftray.addRepositorySearchRoot,
              (folderPath) => {
                if (requestId === repositoryPickerRequestRef.current) {
                  void openRepositoryPicker(folderPath);
                }
              }
            ).catch((caughtError: unknown) => {
              if (requestId === repositoryPickerRequestRef.current) {
                setError(errorMessage(caughtError));
              }
            });
          }}
          onRefresh={() => {
            const requestId = repositoryPickerRequestRef.current;
            const folderPath = repositoryPickerFolder;
            void window.difftray
              .refreshRepositoryCatalog()
              .then(() => {
                if (requestId === repositoryPickerRequestRef.current) {
                  void openRepositoryPicker(folderPath);
                }
              })
              .catch((caughtError: unknown) => {
                if (requestId === repositoryPickerRequestRef.current) {
                  setError(errorMessage(caughtError));
                }
              });
          }}
          onShowAllRepositories={() => {
            setRepositoryPickerFolder(undefined);
          }}
          openProjects={recentProjects}
          scanFolder={
            repositoryPickerFolder
              ? {
                  path: repositoryPickerFolder,
                  scanning: repositorySearchRoots.some(
                    (searchRoot) =>
                      searchRoot.path === repositoryPickerFolder && searchRoot.scanning
                  )
                }
              : undefined
          }
        />
      ) : null}

      {droppedRepositoryPreview.length > 0 ? (
        <DroppedRepositoryPreview
          candidates={droppedRepositoryPreview}
          onCancel={() => setDroppedRepositoryPreview([])}
          onOpen={(candidateIds, rememberSearchFolders) => {
            setDroppedRepositoryPreview([]);
            void runWorkspaceLoad(
              () =>
                window.difftray.openDroppedRepositoryPreview({
                  candidateIds,
                  rememberSearchFolders
                }),
              undefined,
              {
                detail: `${String(candidateIds.length)} selected`,
                title: "Opening repositories"
              }
            );
          }}
        />
      ) : null}

      {worktreePickerProject ? (
        <WorktreePicker
          onClose={() => {
            invalidateWorktreePathCopyRequest(worktreePathCopyRequestRef);
            worktreePickerRequestRef.current += 1;
            worktreePickerTargetRef.current = undefined;
            setWorktreePickerProject(undefined);
          }}
          onCopyPath={(worktree) => {
            const requestId = ++worktreePathCopyRequestRef.current;
            setError(undefined);
            void window.difftray
              .copyWorktreePath(worktreePickerProject.id, worktree.id)
              .catch((caughtError: unknown) => {
                if (
                  isLatestWorktreePathCopyRequest(
                    requestId,
                    worktreePathCopyRequestRef.current
                  )
                ) {
                  setError(errorMessage(caughtError));
                }
              });
          }}
          onEditLabel={(worktree) => {
            openLabelEditor(worktreePickerProject.id, worktree);
          }}
          onRefresh={() => {
            void openWorktreePicker(worktreePickerProject);
          }}
          onResetLabel={(worktree) => {
            void resetWorktreeLabel(worktreePickerProject.id, worktree.id);
          }}
          onSelect={(worktree) => {
            void selectWorktree(worktree);
          }}
          projectName={worktreePickerProject.repositoryName ?? worktreePickerProject.name}
          worktrees={worktrees}
        />
      ) : null}

      {labelEditor ? (
        <WorktreeLabelDialog
          key={labelEditor.requestId}
          {...(labelEditor.initialLabel
            ? { initialLabel: labelEditor.initialLabel }
            : {})}
          onCancel={() => {
            labelEditorRequestRef.current += 1;
            setLabelEditor(undefined);
          }}
          onRetryTarget={() => {
            void retryLabelEditorTarget();
          }}
          onSave={saveWorktreeLabel}
          subject={labelEditor.subject}
          {...(labelEditor.targetError ? { targetError: labelEditor.targetError } : {})}
          targetPending={labelEditor.targetPending === true}
        />
      ) : null}

      {settingsOpen ? (
        <SettingsPanel
          appSettings={appSettings}
          appVersion={appVersion}
          companionPairing={companionPairing}
          companionState={companionState}
          disabled={loadState === "loading"}
          editorOptions={editorOptions}
          onClose={closeSettings}
          onCancelCompanionPairing={() => {
            void cancelCompanionPairing();
          }}
          onCheckForUpdates={() => {
            void checkForUpdates();
          }}
          onChangeAppSettings={(patch) => {
            void persistAppSettings(patch);
          }}
          onRespondToCompanionPairRequest={(input) => {
            void respondToCompanionPairRequest(input);
          }}
          onRevokeCompanionDevice={(id) => {
            void revokeCompanionDevice(id);
          }}
          onStartCompanionPairing={() => {
            void startCompanionPairing();
          }}
          onToggleCompanion={(enabled) => {
            void toggleCompanion(enabled);
          }}
          platform={window.difftray.platform}
          updatePhase={updatePhase}
          repositorySearchRoots={repositorySearchRoots}
          repositorySearchRootSuggestions={repositorySearchRootSuggestions}
          onAddRepositorySearchRoot={() => {
            void runRepositorySearchRootAction(() =>
              window.difftray.addRepositorySearchRoot()
            );
          }}
          onAddSuggestedRepositorySearchRoot={(suggestionId) => {
            void runRepositorySearchRootAction(() =>
              window.difftray.addSuggestedRepositorySearchRoot(suggestionId)
            );
          }}
          onCancelRepositoryScan={(rootId) => {
            void window.difftray
              .cancelRepositoryScan(rootId)
              .catch((caughtError: unknown) => setError(errorMessage(caughtError)));
          }}
          onRefreshRepositorySearchRoot={(rootId) => {
            void runRepositorySearchRootAction(() =>
              window.difftray.refreshRepositorySearchRoot(rootId)
            );
          }}
          onRemoveRepositorySearchRoot={(rootId) => {
            void runRepositorySearchRootAction(() =>
              window.difftray.removeRepositorySearchRoot(rootId)
            );
          }}
        />
      ) : null}
    </main>
  );
}

function nextPaint(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        resolve();
      });
    });
  });
}

export function isGlobalShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }

  // File rows intentionally retain the review shortcuts when focused. Selection
  // moves focus between these buttons, so treating them like generic controls
  // would make only the first Arrow/J/K/R key press work.
  if (target.closest("button[data-file-path]")) {
    return false;
  }

  return Boolean(
    target.closest(
      'button, [role="button"], [role="menuitem"], [role="option"], [role="listbox"], [tabindex]:not([tabindex="-1"]), select, textarea, input, [contenteditable="true"]'
    )
  );
}
