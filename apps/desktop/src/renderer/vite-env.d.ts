/// <reference types="vite/client" />

export {};

declare global {
  type AgentSetupInfo = import("../shared/agent-setup-types.js").AgentSetupInfo;
  type AgentCheckResult = import("../shared/agent-setup-types.js").AgentCheckResult;

  type CliInstallStatus = {
    readonly kind: "absent" | "installed" | "repairable" | "blocked" | "unavailable";
    readonly command: "difftray" | "difftray-alpha";
    readonly destination: string;
    readonly invocation: string;
    readonly onPath: boolean;
    readonly pathInstruction: string | null;
    readonly reason: string | null;
  };
  type DifftrayApi = {
    readonly appVersion: () => Promise<string>;
    readonly getAgentSetup: () => Promise<AgentSetupInfo>;
    readonly installAgentSkill: (
      target: import("../shared/agent-setup-types.js").AgentSkillTarget
    ) => Promise<AgentSetupInfo>;
    readonly checkAgentConnection: () => Promise<AgentCheckResult>;
    readonly openAgentGuide: () => Promise<void>;
    readonly getCliInstallStatus: () => Promise<CliInstallStatus>;
    readonly installCli: () => Promise<CliInstallStatus>;
    readonly platform: string;
    readonly cancelCompanionPairing: () => Promise<CompanionStateView>;
    readonly checkForUpdates: () => Promise<UpdatePhase>;
    readonly getCompanionState: () => Promise<CompanionStateView>;
    readonly getUpdatePhase: () => Promise<UpdatePhase>;
    readonly installAndRelaunch: () => Promise<void>;
    readonly onCompanionStateChanged: (
      listener: CompanionStateChangedListener
    ) => () => void;
    readonly onApplicationCommand: (
      listener: (command: ApplicationCommand) => void
    ) => () => void;
    readonly onUpdatePhase: (listener: UpdatePhaseListener) => () => void;
    readonly closeProject: (projectId: string) => Promise<readonly RecentProjectView[]>;
    readonly forgetProject: (projectId: string) => Promise<readonly RecentProjectView[]>;
    readonly copyReviewCommentsReport: (
      input: CopyReviewCommentsReportInput
    ) => Promise<CopyReviewCommentsReportResult>;
    readonly copyCompanionStoreLink: (store: CompanionStore) => Promise<void>;
    readonly copyProjectPath: (projectId: string) => Promise<void>;
    readonly copyWorktreePath: (projectId: string, worktreeId: string) => Promise<void>;
    readonly createReviewComment: (
      input: CreateReviewCommentInput
    ) => Promise<CreateReviewCommentResult>;
    readonly deleteReviewComment: (
      input: DeleteReviewCommentInput
    ) => Promise<DeleteReviewCommentResult>;
    readonly createReviewFileComment: (
      input: CreateReviewFileCommentInput
    ) => Promise<CreateReviewFileCommentResult>;
    readonly deleteReviewFileComment: (
      input: DeleteReviewFileCommentInput
    ) => Promise<DeleteReviewFileCommentResult>;
    readonly deleteReviewNote: (
      input: ReviewNoteTargetInput
    ) => Promise<DeleteReviewNoteResult>;
    readonly saveReviewNote: (
      input: SaveReviewNoteInput
    ) => Promise<SaveReviewNoteResult>;
    readonly setReviewNoteDismissed: (
      input: SetReviewNoteDismissedInput
    ) => Promise<SetReviewNoteDismissedResult>;
    readonly updateReviewFileComment: (
      input: UpdateReviewFileCommentInput
    ) => Promise<UpdateReviewFileCommentResult>;
    readonly getAppSettings: () => Promise<AppSettingsView>;
    readonly getProjectReviewSummary: (
      projectId: string
    ) => Promise<ProjectReviewSummaryView | null>;
    readonly listInstalledEditors: () => Promise<readonly EditorPresetView[]>;
    readonly listProjectBranchRefs: (projectId: string) => Promise<readonly string[]>;
    readonly listProjectRecentCommits: (
      projectId: string
    ) => Promise<readonly RecentCommitView[]>;
    readonly listRecentProjects: () => Promise<readonly RecentProjectView[]>;
    readonly listKnownProjects: () => Promise<readonly RecentProjectView[]>;
    readonly listRepositoryCatalog: () => Promise<readonly RepositoryCatalogView[]>;
    readonly listRepositorySearchRoots: () => Promise<
      readonly RepositorySearchRootView[]
    >;
    readonly listRepositorySearchRootSuggestions: () => Promise<
      readonly RepositorySearchRootSuggestionView[]
    >;
    readonly listProjectWorktrees: (
      projectId: string
    ) => Promise<readonly RepositoryWorktreeView[]>;
    readonly respondToCompanionPairRequest: (
      input: RespondToCompanionPairRequestInput
    ) => Promise<CompanionStateView>;
    readonly revokeCompanionDevice: (id: string) => Promise<CompanionStateView>;
    readonly saveProjectTabOrder: (projectIds: readonly string[]) => Promise<void>;
    readonly setWorktreeLabel: (
      projectId: string,
      worktreeId: string,
      label: string | null
    ) => Promise<RepositoryWorktreeView>;
    readonly setCompanionEnabled: (enabled: boolean) => Promise<CompanionStateView>;
    readonly startCompanionPairing: () => Promise<CompanionPairingStateView>;
    readonly loadFileDiff: (
      input: LoadFileDiffInput
    ) => Promise<ReviewFileDiffContentView | null>;
    readonly loadFileImage: (input: LoadFileImageInput) => Promise<FileImageView | null>;
    readonly loadReviewedBaseline: (
      input: LoadReviewedBaselineInput
    ) => Promise<ReviewedBaselineView | null>;
    readonly loadProject: (
      projectId: string,
      options?: LoadProjectOptions
    ) => Promise<ReviewWorkspaceView | null>;
    readonly onProjectChanged: (listener: ProjectChangedListener) => () => void;
    readonly onProjectClosed: (
      listener: (event: ProjectClosedEvent) => void
    ) => () => void;
    readonly agentRendererReady: () => Promise<void>;
    readonly acknowledgeAgentOpen: (input: {
      requestId: string;
      projectId: string;
      reviewTargetId: string;
      status: "selected" | "load_failed" | "busy";
    }) => Promise<void>;
    readonly onAgentOpenCancelled: (listener: (requestId: string) => void) => () => void;
    readonly onProjectsOpened: (
      listener: (event: ProjectsOpenedEvent) => void
    ) => () => void;
    readonly onProjectLoadProgress: (listener: ProjectLoadProgressListener) => () => void;
    readonly onWorktreeLabelsChanged: (
      listener: (event: WorktreeLabelsChangedEvent) => void
    ) => () => void;
    readonly onWorktreeChangeCount: (
      listener: (event: WorktreeChangeCountEvent) => void
    ) => () => void;
    readonly markFileReviewed: (
      input: MarkFileReviewedInput
    ) => Promise<MarkReviewedResult>;
    readonly openFileInEditor: (input: OpenFileInEditorInput) => Promise<OpenFileResult>;
    readonly openCompanionStore: (store: CompanionStore) => Promise<void>;
    readonly openLocalNetworkSettings: () => Promise<void>;
    readonly openProjectInFinder: (projectId: string) => Promise<void>;
    readonly setSelectedFileAvailable: (available: boolean) => Promise<void>;
    readonly showFileInFinder: (input: OpenFileInEditorInput) => Promise<OpenFileResult>;
    readonly openProject: () => Promise<ReviewWorkspaceView | null>;
    readonly openDroppedRepositories: (
      files: readonly File[]
    ) => Promise<ReviewWorkspaceView | null>;
    readonly previewDroppedRepositories: (
      files: readonly File[]
    ) => Promise<readonly DroppedRepositoryPreviewView[]>;
    readonly openDroppedRepositoryPreview: (input: {
      readonly candidateIds: readonly string[];
      readonly rememberSearchFolders: boolean;
    }) => Promise<ReviewWorkspaceView | null>;
    readonly openKnownProject: (projectId: string) => Promise<ReviewWorkspaceView | null>;
    readonly openRepositoryCatalogEntry: (
      repositoryId: string
    ) => Promise<ReviewWorkspaceView | null>;
    readonly openRepositoryCatalogEntries: (
      repositoryIds: readonly string[]
    ) => Promise<ReviewWorkspaceView | null>;
    readonly openRepositoryPickerEntries: (input: {
      readonly knownProjectIds: readonly string[];
      readonly repositoryIds: readonly string[];
    }) => Promise<ReviewWorkspaceView | null>;
    readonly addRepositorySearchRoot: () => Promise<string | null>;
    readonly addSuggestedRepositorySearchRoot: (suggestionId: string) => Promise<void>;
    readonly refreshRepositoryCatalog: () => Promise<void>;
    readonly refreshRepositorySearchRoot: (rootId: string) => Promise<void>;
    readonly cancelRepositoryScan: (rootId: string) => Promise<void>;
    readonly removeRepositorySearchRoot: (rootId: string) => Promise<void>;
    readonly onRepositoryScanProgress: (
      listener: (progress: RepositoryScanProgressView) => void
    ) => () => void;
    readonly onRepositoryQuickOpenRequested: (listener: () => void) => () => void;
    readonly onRepositoryScanFolderRequested: (listener: () => void) => () => void;
    readonly openProjectWorktree: (
      projectId: string,
      worktreeId: string
    ) => Promise<ReviewWorkspaceView>;
    readonly getProjectSettings: (projectId: string) => Promise<ProjectSettingsView>;
    readonly updateProjectSettings: (
      input: UpdateProjectSettingsInput
    ) => Promise<ProjectSettingsView>;
    readonly updateProjectDiffTarget: (
      input: UpdateProjectDiffTargetInput
    ) => Promise<ReviewWorkspaceView>;
    readonly updateAppSettings: (
      input: UpdateAppSettingsInput
    ) => Promise<AppSettingsView>;
    readonly updateReviewComment: (
      input: UpdateReviewCommentInput
    ) => Promise<UpdateReviewCommentResult>;
    readonly unmarkFileReviewed: (
      input: MarkFileReviewedInput
    ) => Promise<UnmarkReviewedResult>;
  };

  type ThemeMode = "dark" | "light" | "system";

  type ApplicationCommand =
    | "file-show-in-finder"
    | "open-settings"
    | "repository-close"
    | "repository-forget"
    | "repository-refresh"
    | "repository-show-in-finder"
    | "repository-worktrees"
    | "view-filter-files"
    | "view-go-to-file"
    | "view-split-diff"
    | "view-toggle-file-list"
    | "view-toggle-ignore-whitespace"
    | "view-toggle-rendered-view"
    | "view-toggle-wrap-lines"
    | "view-unified-diff";

  type CompanionStateChangedListener = (state: CompanionStateView) => void;

  type CompanionAddressView = {
    readonly address: string;
    readonly host: string;
    readonly isTailscale: boolean;
  };

  type CompanionDeviceView = {
    readonly createdAt: string;
    readonly id: string;
    readonly lastSeenAt?: string;
    readonly name: string;
    readonly platform: string;
    readonly publicKey: string;
    readonly revokedAt?: string;
  };

  type CompanionPairingQrPayload = {
    readonly addresses: readonly string[];
    readonly expiresAt: string;
    readonly kind: "difftray-pairing";
    readonly protocolVersion: number;
    readonly secret: string;
    readonly serverId: string;
    readonly serverName: string;
    readonly serverPublicKey: string;
  };

  type CompanionPairingStateView = {
    readonly code: string;
    readonly expiresAt: string;
    readonly qrPayload: CompanionPairingQrPayload;
  };

  type CompanionPendingPairRequestView = {
    readonly deviceId: string;
    readonly deviceName: string;
    readonly devicePublicKey: string;
    readonly devicePublicKeyFingerprint: string;
    readonly expiresAt: string;
    readonly id: string;
    readonly platform: "android" | "ios";
  };

  type CompanionDiscoveryStateView =
    | { readonly status: "starting"; readonly name: string }
    | { readonly status: "advertising"; readonly name: string }
    | {
        readonly status: "blocked";
        readonly name: string;
        readonly errorCode: string;
      }
    | {
        readonly status: "failed";
        readonly name: string;
        readonly errorCode: string;
      };

  type CompanionStateView = {
    readonly activePairing: CompanionPairingStateView | null;
    readonly addresses: readonly CompanionAddressView[];
    readonly devices: readonly CompanionDeviceView[];
    readonly discovery?: CompanionDiscoveryStateView;
    readonly enabled: boolean;
    readonly errorMessage?: string;
    readonly pendingPairRequests: readonly CompanionPendingPairRequestView[];
    readonly port?: number;
    readonly status: "error" | "running" | "stopped";
  };

  type RespondToCompanionPairRequestInput = {
    readonly approved: boolean;
    readonly id: string;
  };

  type AppSettingsView = {
    readonly autoCollapseHunksOver: number;
    readonly companionEnabled: boolean;
    readonly companionPort: number;
    readonly defaultDiffMode: "split" | "unified";
    readonly editorArgs: string;
    readonly editorArgList: readonly string[];
    readonly editorCommand: string;
    readonly editorMode: "preset" | "system";
    readonly hideWhitespaceOnlyChanges: boolean;
    readonly renderMatchingFiles: boolean;
    readonly notifyOnDrift: boolean;
    readonly reviewResetTrigger: "commit_sha" | "diff_content" | "line_count";
    readonly showGeneratedFiles: boolean;
    readonly showSinceReview: boolean;
    readonly themeMode: ThemeMode;
    readonly wrapDiffLines: boolean;
  };

  type EditorPresetView = {
    readonly args: readonly string[];
    readonly command: string;
    readonly iconDataUrl?: string;
    readonly id: string;
    readonly name: string;
  };

  type RecentProjectView = {
    readonly customLabel?: string;
    readonly defaultBaseRef?: string;
    readonly defaultCommitRef?: string;
    readonly defaultDiffTargetMode?: "branch" | "commit" | "working_tree";
    readonly id: string;
    readonly lastOpenedAt?: string;
    readonly name: string;
    readonly path: string;
    readonly repositoryName?: string;
    readonly reviewSummary?: ProjectReviewSummaryView;
    readonly worktreeName?: string;
  };

  type RepositoryWorktreeView = {
    readonly branchName?: string;
    readonly changeCount?: number;
    readonly customLabel?: string;
    readonly displayName: string;
    readonly displayPath: string;
    readonly headSha?: string;
    readonly id: string;
    readonly locked: boolean;
    readonly shortHeadSha?: string;
    readonly state: "available" | "current" | "open";
  };

  type RepositoryCatalogView = {
    readonly available: boolean;
    readonly id: string;
    readonly lastSeenAt: string;
    readonly name: string;
    readonly path: string;
    readonly rootId: string;
  };

  type RepositoryScanProgressView = {
    readonly rootId: string;
    readonly scannedDirectories: number;
    readonly skippedDirectories: number;
    readonly status: "cancelled" | "complete" | "failed" | "scanning";
  };

  type RepositorySearchRootView = {
    readonly enabled: boolean;
    readonly id: string;
    readonly lastScanCompletedAt?: string;
    readonly lastScanError?: string;
    readonly path: string;
    readonly repositoryCount: number;
    readonly scannedDirectories?: number;
    readonly scanning: boolean;
    readonly skippedDirectories?: number;
  };

  type RepositorySearchRootSuggestionView = {
    readonly id: string;
    readonly name: string;
    readonly path: string;
  };

  type DroppedRepositoryPreviewView = {
    readonly displayPath: string;
    readonly id: string;
    readonly name: string;
    readonly rememberEligible: boolean;
  };

  type RecentCommitView = {
    readonly authoredAt: string;
    readonly sha: string;
    readonly shortSha: string;
    readonly subject: string;
  };

  type LoadProjectOptions = {
    readonly reportProgress?: boolean;
  };

  type ProjectReviewSummaryView = {
    readonly attentionCount: number;
    readonly progress: ReviewProgressView;
  };

  type ProjectWatchReason =
    "deleted" | "git_metadata" | "selection_followed" | "watcher_error" | "worktree";

  type FollowedSelection = {
    readonly fromShortSha: string;
    readonly occurrenceId: string;
    readonly toShortSha: string;
    readonly toSha: string;
  };

  type ProjectChangedEvent = {
    readonly errorMessage?: string;
    readonly followed?: FollowedSelection;
    readonly projectId: string;
    readonly projectPath: string;
    readonly reasons: readonly ProjectWatchReason[];
    readonly sequence: number;
  };

  type ProjectChangedListener = (event: ProjectChangedEvent) => void;

  type ProjectsOpenedEvent = {
    readonly focusProjectId: string;
    readonly agentOpenRequestId?: string;
    readonly expectedReviewTargetId?: string;
    readonly projectIds: readonly string[];
  };

  type ProjectClosedEvent = import("../shared/project-closed.js").ProjectClosedEvent;

  type WorktreeLabelsChangedEvent = {
    readonly worktreeId: string;
    readonly worktreePath: string;
  };

  type WorktreeChangeCountEvent = {
    readonly changeCount: number;
    readonly worktreePath: string;
  };

  type ProjectLoadProgressPhase =
    | "loading_files"
    | "preparing_workspace"
    | "resolving_review_state"
    | "resolving_target"
    | "scanning_files";

  type ProjectLoadProgressView = {
    readonly loadedFiles?: number;
    readonly message: string;
    readonly path?: string;
    readonly phase: ProjectLoadProgressPhase;
    readonly projectId: string;
    readonly projectName: string;
    readonly projectPath: string;
    readonly totalFiles?: number;
  };

  type ProjectLoadProgressListener = (progress: ProjectLoadProgressView) => void;

  type UpdatePhase =
    | { readonly kind: "idle" }
    | { readonly kind: "checking" }
    | { readonly kind: "available"; readonly version: string }
    | { readonly kind: "downloading"; readonly percent: number; readonly version: string }
    | { readonly kind: "downloaded"; readonly version: string }
    | { readonly kind: "error"; readonly message: string };

  type UpdatePhaseListener = (phase: UpdatePhase) => void;

  type ReviewProgressView = {
    readonly reviewedVisibleFiles: number;
    readonly totalVisibleReviewableFiles: number;
  };

  type ReviewFileView = {
    readonly additions: number;
    readonly deletions: number;
    readonly diffHash: string;
    readonly diffLoaded: boolean;
    readonly generated: boolean;
    readonly invalidated: boolean;
    readonly newText?: string;
    readonly oldText?: string;
    readonly path: string;
    readonly patch?: string;
    readonly previousPath?: string;
    readonly reviewable: boolean;
    readonly reviewed: boolean;
    readonly sinceReviewAvailable?: true;
    readonly status: "added" | "deleted" | "mode_changed" | "modified" | "renamed";
    readonly visible: boolean;
  };

  type ReviewCommentSide = "additions" | "deletions";

  type FeedbackActor =
    | { readonly kind: "human" }
    | { readonly kind: "agent"; readonly name: string; readonly runId: string };

  type ReviewCommentView = {
    readonly createdBy?: FeedbackActor;
    readonly lastEditedBy?: FeedbackActor;
    readonly body: string;
    readonly createdAt: string;
    readonly diffHash: string;
    readonly id: string;
    readonly lineEnd: number;
    readonly lineStart: number;
    /** Desktop only; the companion server removes outdated comments. */
    readonly outdated?: {
      readonly excerpt: readonly {
        readonly kind: "commented" | "context";
        readonly lineNumber: number;
        readonly text: string;
      }[];
    };
    readonly path: string;
    readonly previousPath?: string;
    readonly side: ReviewCommentSide;
    readonly updatedAt: string;
  };

  type LoadFileDiffInput = {
    /** The displayed review target; the main process answers null for another one. */
    readonly expectedReviewTargetId?: string;
    readonly path: string;
    readonly projectId: string;
  };

  type FileImageSide = "new" | "old";
  type FileImageStatus = "added" | "deleted" | "mode_changed" | "modified" | "renamed";

  type ReviewedBaselineView = {
    readonly baseChanged: boolean;
    readonly reviewedDiffHash: string;
    readonly text: string;
  };

  type LoadReviewedBaselineInput = {
    readonly diffHash: string;
    readonly expectedReviewTargetId: string;
    readonly path: string;
    readonly previousPath?: string;
    readonly projectId: string;
  };

  type LoadFileImageInput = {
    readonly diffHash: string;
    readonly path: string;
    readonly previousPath?: string;
    readonly projectId: string;
    readonly side: FileImageSide;
    readonly status: FileImageStatus;
  };

  type FileImageView = {
    readonly diffHash: string;
    readonly image: {
      readonly dataBase64: string;
      readonly height: number;
      readonly mimeType: "image/jpeg" | "image/png" | "image/webp";
      readonly width: number;
    };
    readonly side: FileImageSide;
  };

  type ReviewFileDiffContentView = {
    readonly additions: number;
    readonly deletions: number;
    readonly newText?: string;
    readonly oldText?: string;
    readonly patch: string;
    readonly path: string;
    readonly status: ReviewFileView["status"];
  };

  type ReviewFileCommentView = {
    readonly createdBy?: FeedbackActor;
    readonly lastEditedBy?: FeedbackActor;
    readonly body: string;
    readonly createdAt: string;
    readonly diffHash: string;
    readonly id: string;
    /** Desktop only; the companion server removes outdated comments. */
    readonly outdated?: { readonly patch: readonly string[] };
    readonly path: string;
    readonly previousPath?: string;
    readonly updatedAt: string;
  };

  type ReviewNoteView = {
    readonly noteVersion?: string;
    readonly lastEditedBy?: FeedbackActor;
    readonly body: string;
    readonly createdAt: string;
    readonly dismissedAt?: string;
    readonly updatedAt: string;
  };

  type CreateReviewFileCommentInput = {
    readonly body: string;
    readonly displayedDiffHash: string;
    readonly path: string;
    readonly projectId: string;
    readonly reviewTargetId: string;
  };

  type CreateReviewFileCommentResult =
    | {
        readonly fileComment: ReviewFileCommentView;
        readonly status: "created";
      }
    | {
        readonly reason: "file_missing" | "stale_diff";
        readonly status: "rejected";
      };

  type UpdateReviewFileCommentInput = {
    readonly body: string;
    readonly id: string;
  };

  type UpdateReviewFileCommentResult =
    | {
        readonly fileComment: ReviewFileCommentView;
        readonly status: "updated";
      }
    | {
        readonly reason: "comment_missing";
        readonly status: "rejected";
      };

  type DeleteReviewFileCommentInput = {
    readonly id: string;
  };

  type DeleteReviewFileCommentResult =
    | {
        readonly status: "deleted";
      }
    | {
        readonly reason: "comment_missing";
        readonly status: "rejected";
      };

  type ReviewNoteTargetInput = {
    readonly projectId: string;
    readonly reviewTargetId: string;
  };

  type SaveReviewNoteInput = ReviewNoteTargetInput & {
    readonly body: string;
  };

  type SaveReviewNoteResult =
    | {
        readonly reviewNote: ReviewNoteView;
        readonly status: "saved";
      }
    | {
        readonly reason: "stale_diff";
        readonly status: "rejected";
      };

  type SetReviewNoteDismissedInput = ReviewNoteTargetInput & {
    readonly dismissed: boolean;
  };

  type SetReviewNoteDismissedResult =
    | {
        readonly reviewNote: ReviewNoteView;
        readonly status: "updated";
      }
    | {
        readonly reason: "note_missing" | "stale_diff";
        readonly status: "rejected";
      };

  type DeleteReviewNoteResult =
    | {
        readonly status: "deleted";
      }
    | {
        readonly reason: "note_missing" | "stale_diff";
        readonly status: "rejected";
      };

  type ReviewWorkspaceView = {
    /** Desktop only; the companion server removes it. */
    readonly followedCommit?: {
      readonly fromShortSha: string;
      readonly toShortSha: string;
      readonly toSha: string;
      readonly occurrenceId: string;
    };
    readonly noteVersion?: string;
    readonly comments: readonly ReviewCommentView[];
    readonly fileComments?: readonly ReviewFileCommentView[];
    readonly reviewNote?: ReviewNoteView | null;
    readonly files: readonly ReviewFileView[];
    readonly project: RecentProjectView;
    readonly progress: ReviewProgressView;
    readonly reviewTarget: {
      readonly baseRefName?: string;
      readonly commitSha?: string;
      readonly commitShortSha?: string;
      readonly commitSubject?: string;
      readonly headRefName?: string;
      readonly headSha: string;
      readonly id: string;
      readonly kind: "branch" | "commit" | "working_tree";
    };
  };

  type CreateReviewCommentInput = {
    readonly body: string;
    readonly displayedDiffHash: string;
    readonly lineEnd: number;
    readonly lineStart: number;
    readonly path: string;
    readonly projectId: string;
    readonly reviewTargetId: string;
    readonly side: ReviewCommentSide;
  };

  type CreateReviewCommentResult =
    | {
        readonly comment: ReviewCommentView;
        readonly status: "created";
      }
    | {
        readonly reason: "file_missing" | "stale_diff";
        readonly status: "rejected";
      };

  type UpdateReviewCommentInput = {
    readonly body: string;
    readonly id: string;
  };

  type UpdateReviewCommentResult =
    | {
        readonly comment: ReviewCommentView;
        readonly status: "updated";
      }
    | {
        readonly reason: "comment_missing";
        readonly status: "rejected";
      };

  type DeleteReviewCommentInput = {
    readonly id: string;
  };

  type DeleteReviewCommentResult =
    | {
        readonly status: "deleted";
      }
    | {
        readonly reason: "comment_missing";
        readonly status: "rejected";
      };

  type CopyReviewCommentsReportInput = {
    readonly expectedCommentIds: readonly string[];
    readonly expectedReviewNoteUpdatedAt?: string | null;
    readonly projectId: string;
    readonly reviewTargetId: string;
  };

  type CopyReviewCommentsReportResult =
    | {
        readonly commentCount: number;
        readonly hasReviewNote: boolean;
        readonly status: "copied";
      }
    | {
        readonly reason: "stale_diff";
        readonly status: "rejected";
      };

  type MarkFileReviewedInput = {
    readonly displayedDiffHash: string;
    readonly path: string;
    readonly projectId: string;
    readonly reviewTargetId: string;
  };

  type MarkReviewedResult =
    | {
        readonly reason: "file_missing" | "stale_diff";
        readonly status: "rejected";
        readonly workspace: ReviewWorkspaceView;
      }
    | {
        readonly status: "marked";
        readonly workspace: ReviewWorkspaceView;
      };

  type UnmarkReviewedResult =
    | {
        readonly reason: "file_missing" | "stale_diff";
        readonly status: "rejected";
        readonly workspace: ReviewWorkspaceView;
      }
    | {
        readonly status: "unmarked";
        readonly workspace: ReviewWorkspaceView;
      };

  type OpenFileInEditorInput = {
    readonly path: string;
    readonly projectId: string;
  };

  type OpenFileResult =
    | {
        readonly reason: "file_missing" | "launch_failed";
        readonly status: "rejected";
      }
    | {
        readonly status: "opened";
      };

  type ProjectSettingsView = {
    readonly fileListCollapsed: boolean;
    readonly fileListWidth: number;
    readonly projectId: string;
  };

  type UpdateProjectSettingsInput = {
    readonly fileListCollapsed: boolean;
    readonly fileListWidth: number;
    readonly projectId: string;
  };

  type UpdateProjectDiffTargetInput =
    | {
        readonly mode: "working_tree";
        readonly projectId: string;
      }
    | {
        readonly baseRefName: string;
        readonly mode: "branch";
        readonly projectId: string;
      }
    | {
        readonly commitRef: string;
        readonly mode: "commit";
        readonly projectId: string;
      };

  type UpdateAppSettingsInput = {
    readonly autoCollapseHunksOver: number;
    readonly companionEnabled: boolean;
    readonly companionPort: number;
    readonly defaultDiffMode: "split" | "unified";
    readonly editorArgList?: readonly string[];
    readonly editorArgs?: string;
    readonly editorCommand?: string;
    readonly editorMode: "preset" | "system";
    readonly hideWhitespaceOnlyChanges: boolean;
    readonly renderMatchingFiles: boolean;
    readonly notifyOnDrift: boolean;
    readonly reviewResetTrigger: "commit_sha" | "diff_content" | "line_count";
    readonly showGeneratedFiles: boolean;
    readonly showSinceReview: boolean;
    readonly themeMode: ThemeMode;
    readonly wrapDiffLines: boolean;
  };

  type CompanionStore = "app-store" | "google-play";

  interface Window {
    readonly difftray: DifftrayApi;
  }
}
