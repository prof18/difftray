import { createCliInstaller, type CliInstallStatus } from "./agent-cli-install.js";
import { createAgentSkillInstaller } from "./agent-skill-install.js";
import { createAgentOpenCoordinator } from "./agent-open-ack.js";
import { prepareAgentOpen, assertAgentOpenActive } from "./agent-open-service.js";
import {
  createAgentWindowEnsurer,
  acquireAgentProfile,
  isBackgroundAgentLaunch,
  optionalAgentServiceFailure
} from "./agent-app-lifecycle.js";
import { startAgentControlServer } from "./agent-control-server.js";
import { createAgentReviewService } from "./agent-review-service.js";
import {
  createLearnHistoryService,
  refreshProjectRepository
} from "./learn-history-service.js";
import { createLearnMarkService } from "./learn-mark-service.js";
import {
  createLearnReportService,
  purgeExpiredLearnReports
} from "./learn-report-service.js";
import { createAgentExportService } from "./agent-export-service.js";
import { createAgentFeedbackService } from "./agent-feedback-service.js";
import {
  AgentProtocolError,
  CLI_PROTOCOL_VERSION,
  GUI_BACKGROUND_ARGUMENT
} from "../shared/agent-protocol.js";
import { formatExplicitReviewReport } from "./review-feedback-service.js";
import {
  createReviewContextService,
  loadExplicitReviewState,
  loadExplicitReviewTarget,
  loadExplicitFileDiff,
  loadExplicitFileSummary,
  loadTargetSummaries,
  selectedReviewSelector
} from "./review-context-service.js";
import {
  captureCommentExcerpt,
  captureFileCommentExcerpt,
  captureNoteExcerpt
} from "./feedback-excerpt-capture.js";
import { KeyedSerialQueue } from "./keyed-serial-queue.js";
import {
  captureReviewBaseline,
  isBaselineEligible,
  loadReviewedBaseline
} from "./review-baseline.js";
import {
  invalidatedAfterUnmark,
  reviewMarkLineageFields,
  type ReviewMarkLineageFields
} from "./review-mark-lineage.js";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  screen,
  shell,
  type WebContents,
  type IpcMainInvokeEvent,
  type NativeImage,
  type OpenDialogOptions
} from "electron";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { checkAgentConnection } from "./agent-setup.js";
import { GUIDE_URL, UNPACKAGED_NOTE } from "../shared/agent-setup-copy.js";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, realpathSync, statSync } from "node:fs";
import { homedir, hostname, networkInterfaces } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";

import {
  createDiffHash,
  createReviewNoteScopeId,
  createReviewTargetId,
  isPathInsideApprovedRoot,
  type ReviewProgress,
  type ReviewTarget
} from "@difftray/core";
import {
  COMPANION_PROTOCOL_VERSION,
  type PairingQrPayload,
  CreateCommentBody as CompanionCreateCommentBody,
  CreateFileCommentBody as CompanionCreateFileCommentBody,
  DiffTargetBody,
  FileDiffStatus,
  FileImageResponse,
  FileImageSide,
  MarkReviewedBody as CompanionMarkReviewedBody,
  ReviewedBaselineView,
  UpdateCommentBody as CompanionUpdateCommentBody,
  WorkspaceSummary,
  type OpenRepositoriesBody,
  type OpenRepositoriesResponse,
  type RepositoryCatalogEntry,
  type RepositoryWorktreeView
} from "@difftray/companion-protocol";
import {
  findGitRepository,
  getGitStatus,
  getWorktreeInfo,
  listGitWorktrees,
  listBranchRefs,
  listRecentCommits,
  loadCommitSubject,
  loadRasterImageSnapshot,
  rasterImageSnapshotWithinSizeLimit,
  readBlobIdAtRef,
  readNewSideTextSnapshot,
  type GitFileDiffSummary,
  type GitLoadedFileDiff
} from "@difftray/git";
import {
  bootstrapStorageFromExistingProfile,
  replaceStorageFromExistingProfile,
  reconcileProjectTabOrder,
  type AppSettingsRecord,
  openStorage,
  type DifftrayStorage,
  type ProjectSettingsRecord,
  type ProjectRecord,
  type StoredProjectRecord
} from "@difftray/storage";

import {
  ProjectWatchService,
  createChokidarProjectWatcherFactory,
  resolveGitProjectWatchPaths,
  type ProjectWatchChangeEvent,
  type WatchedProject
} from "./project-watch-service.js";
import {
  isSafeRepositorySearchRootSuggestion,
  shouldRefreshRepositorySearchRoot
} from "./repository-scan-policy.js";
import {
  externalStoreUrl,
  isTrustedRendererUrl,
  resolveRendererDevUrl,
  resolveSafeProjectFilePath,
  type TrustedRendererLocation,
  trustedEditorLaunchConfig
} from "./security.js";
import {
  readBooleanProperty,
  readEnumProperty,
  readNumberProperty,
  readOptionalBooleanProperty,
  readOptionalStringArrayProperty,
  readOptionalStringProperty,
  readStringArrayProperty,
  readStringProperty,
  readUnknownProperty
} from "./ipc-input.js";
import { editorConfigFromInput, expandEditorArg } from "./editor-launch.js";
import { revealStoredProjectFile } from "./file-finder-open.js";
import { openStoredProjectDirectory } from "./project-folder-open.js";
import { copyStoredProjectPath } from "./project-path-copy.js";
import { closeProjectIfOpen } from "./project-close.js";
import {
  isProjectPathPresent,
  loadUnlessVanished,
  vanishedProjectIds
} from "./vanished-projects.js";
import type {
  ProjectClosedEvent,
  ProjectClosedReason
} from "../shared/project-closed.js";
import {
  createRepositoryOpenService,
  type RepositoryOpenBatchResult
} from "./repository-open-service.js";
import {
  createRepositoryWorktreeService,
  worktreeView
} from "./repository-worktree-service.js";
import {
  createWorktreeLabelService,
  setAgentWorktreeLabel,
  type WorktreeLabelChange
} from "./worktree-label-service.js";
import {
  projectViewsWithLabels,
  projectViewWithLabel,
  type WorktreeLabelProjectionDependencies
} from "./worktree-label-projection.js";
import { createWorktreePathCopyHandler } from "./worktree-path-copy.js";
import {
  resolveAppRuntimeConfig,
  resolveWindowPresentationMode,
  type AppRuntimeConfig
} from "./app-runtime.js";
import { loadAutoUpdater } from "./electron-updater.js";
import { ApplicationMenuController } from "./application-menu.js";
import { sendToBrowserWindow } from "./window-messaging.js";
import { loadWindowState, saveWindowState } from "./window-state.js";
import {
  createCompanionAuthManager,
  createCompanionEnvelopeVerifier,
  getOrCreateCompanionServerIdentity,
  type CompanionAuthManager,
  type CompanionPairingSessionView,
  type PendingPairRequestView
} from "./companion/auth.js";
import {
  companionServerNameForFlavor,
  resolveCompanionServerName
} from "./companion/server-name.js";
import {
  CompanionLifecycleController,
  CompanionWorkspaceChangeBroadcaster,
  type CompanionDiscoveryState
} from "./companion/lifecycle.js";
import { CompanionProjectList } from "./companion/project-list.js";
import { createCompanionServer } from "./companion/server.js";
import { companionReportedAddresses } from "./companion/server-addresses.js";
import { CompanionWorkspaceCache } from "./companion/workspace-cache.js";
import { UpdateCheckScheduler } from "./update-check-scheduler.js";
import { UpdateState, type UpdateEvent, type UpdatePhase } from "./update-state.js";
import { ProjectSummaryCoordinator } from "./project-summary-coordinator.js";
import {
  discoverRepositories,
  isRepositoryScanAbort
} from "./repository-discovery-service.js";
import {
  previewDroppedRepositoryCandidates,
  rememberDroppedRepositorySearchRoots
} from "./repository-drop-preview.js";
import { listCompanionRepositoryCatalog as listCompanionRepositoryCatalogView } from "./repository-catalog-service.js";
import {
  activeCompanionDeviceRecords,
  appSettingsView,
  fileDiffFromGit,
  patchForDiff,
  projectProgressFromGit,
  projectView,
  reviewCommentView,
  reviewFileCommentView,
  reviewNoteView,
  projectReviewSummaryView,
  reviewTargetFromRecord,
  sameCommentIds,
  settingsView,
  summarizePatch,
  trimmedNoteBody,
  workspaceWithUpdatedReviewState,
  type AppSettingsView,
  type FileReviewStateWithSummary,
  type ProjectLoadProgressPatch,
  type ProjectLoadProgressView,
  type ProjectReviewSummaryView,
  type ProjectSettingsView,
  type RecentProjectView,
  type ReviewFileDiffContentView,
  type ReviewCommentView,
  type ReviewFileCommentView,
  type DesktopReviewWorkspaceView,
  type ReviewNoteView,
  type ReviewWorkspaceView
} from "./view-models.js";
import {
  discoverMacOSApplicationPathsByName,
  macOSBundleIconPath
} from "./editor-discovery.js";
import {
  installedEditorPresetViews,
  type EditorPresetView
} from "./editor-preset-views.js";
import { elapsedSince, logMainPerformance } from "./main-performance.js";
import { reviewWorkspaceView } from "./project-workspace-view.js";
import {
  followedCommitFor,
  followRewrittenSelection,
  type FollowedCommit
} from "./commit-rewrite-carry.js";
import {
  companionFileDiffResponse,
  displayedFileDiffContent,
  type LoadedProjectFileDiff
} from "./file-diff-response.js";
import {
  loadValidatedFileImage,
  requiredFileImagePreflightSides
} from "./file-image-loader.js";
import {
  StaleReviewTargetError,
  type CompanionDeps,
  type MarkResult as CompanionMarkResult,
  type UnmarkResult as CompanionUnmarkResult
} from "./companion/api.js";

const rendererDevUrlFromEnv = process.env.DIFFTRAY_RENDERER_URL;
const bootProjectPath = process.env.DIFFTRAY_BOOT_PROJECT;
const projectWatchersEnabled = process.env.DIFFTRAY_ENABLE_PROJECT_WATCHERS === "1";
const userDataPath = process.env.DIFFTRAY_USER_DATA_DIR;
const importProductionStorage = process.argv.includes("--import-production-storage");
const macLocalNetworkSettingsUrl =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork";
const windowPresentationMode = resolveWindowPresentationMode(
  process.env.DIFFTRAY_WINDOW_PRESENTATION
);

// showInactive() alone still lets macOS activate the app at launch, which pulls
// focus away from whatever the user is typing in. An accessory app never
// becomes frontmost on its own, so automated runs stay in the background.
if (windowPresentationMode === "inactive" && process.platform === "darwin") {
  app.setActivationPolicy("accessory");
}

let mainWindow: BrowserWindow | undefined;
const agentOpenCoordinator = createAgentOpenCoordinator({
  getRendererSenderId: () =>
    mainWindow && !mainWindow.isDestroyed() ? mainWindow.webContents.id : undefined
});
let projectWatchService: ProjectWatchService | undefined;
let projectSummaryCoordinator:
  ProjectSummaryCoordinator<ProjectReviewSummaryView> | undefined;
let worktreeChangeCountCoordinator: ProjectSummaryCoordinator<number> | undefined;
const repositoryScans = new Map<
  string,
  { readonly controller: AbortController; readonly promise: Promise<void> }
>();
const droppedRepositoryCandidates = new Map<
  string,
  { readonly path: string; readonly searchRootPath?: string }
>();
let storage: DifftrayStorage | undefined;
let didConfigureAppRuntime = false;
let isQuitting = false;
// Async startup re-reads the flag through a call; TypeScript would otherwise keep
// an earlier `isQuitting` check narrowed across awaits.
function quitStarted(): boolean {
  return isQuitting;
}
const agentBackground = process.argv.includes(GUI_BACKGROUND_ARGUMENT);
let hasProfileLock = false;
let agentControlServer: Awaited<ReturnType<typeof startAgentControlServer>> | undefined;
let resolvedAppRuntimeConfig: AppRuntimeConfig | undefined;
let didWireAutoUpdater = false;
let applicationMenuController: ApplicationMenuController | undefined;
let updateCheckScheduler: UpdateCheckScheduler | undefined;
let updateCheckSchedulerPromise: Promise<UpdateCheckScheduler | undefined> | undefined;
let companionLifecycleController: CompanionLifecycleController | undefined;
let companionWorkspaceChangeBroadcaster: CompanionWorkspaceChangeBroadcaster | undefined;
let companionProjectList: CompanionProjectList | undefined;
let companionAuthManager: CompanionAuthManager | undefined;
let trustedRendererLocation: TrustedRendererLocation | undefined;
const updateState = new UpdateState();
const companionWorkspaceCache = new CompanionWorkspaceCache(loadProjectWorkspace);
const copyWorktreePath = createWorktreePathCopyHandler({
  resolvePath: (projectId, worktreeId) =>
    repositoryWorktreeService().resolvePath(projectId, worktreeId),
  writeText: (worktreePath) => {
    void clipboard.writeText(worktreePath);
  }
});

type ProjectLoadProgressReporter = (progress: ProjectLoadProgressPatch) => void;

type CompanionAddressView = {
  readonly address: string;
  readonly host: string;
  readonly isTailscale: boolean;
};

type CompanionPairingStateView = {
  readonly code: string;
  readonly expiresAt: string;
  readonly qrPayload: PairingQrPayload;
};

type CompanionDiscoveryStateView = Exclude<
  CompanionDiscoveryState,
  { readonly status: "stopped" }
>;

type CompanionStateView = {
  readonly activePairing: CompanionPairingStateView | null;
  readonly addresses: readonly CompanionAddressView[];
  readonly devices: readonly CompanionDeviceView[];
  readonly discovery?: CompanionDiscoveryStateView;
  readonly enabled: boolean;
  readonly errorMessage?: string;
  readonly pendingPairRequests: readonly PendingPairRequestView[];
  readonly port?: number;
  readonly status: "error" | "running" | "stopped";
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

type OpenFileInEditorResult =
  | {
      readonly reason: "file_missing" | "launch_failed";
      readonly status: "rejected";
    }
  | {
      readonly status: "opened";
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

type UpdateReviewCommentResult =
  | {
      readonly comment: ReviewCommentView;
      readonly status: "updated";
    }
  | {
      readonly reason: "comment_missing";
      readonly status: "rejected";
    };

type DeleteReviewCommentResult =
  | {
      readonly status: "deleted";
    }
  | {
      readonly reason: "comment_missing";
      readonly status: "rejected";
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

type UpdateReviewFileCommentResult =
  | {
      readonly fileComment: ReviewFileCommentView;
      readonly status: "updated";
    }
  | {
      readonly reason: "comment_missing";
      readonly status: "rejected";
    };

type DeleteReviewFileCommentResult = DeleteReviewCommentResult;

type SaveReviewNoteResult =
  | {
      readonly reviewNote: ReviewNoteView;
      readonly status: "saved";
    }
  | {
      readonly reason: "stale_diff";
      readonly status: "rejected";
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

const createMainWindow = async (): Promise<void> => {
  const icon = appIconImage();
  const windowStatePath = path.join(app.getPath("userData"), "window-state.json");
  const savedWindowState = loadWindowState(
    windowStatePath,
    screen.getAllDisplays().map((display) => display.workArea)
  );
  const savedBounds = savedWindowState?.bounds;
  const window = new BrowserWindow({
    backgroundColor: "#ffffff",
    height: savedBounds?.height ?? 820,
    ...(icon ? { icon } : {}),
    minHeight: 600,
    minWidth: 900,
    show: false,
    title: "Difftray",
    ...(savedBounds ? { x: savedBounds.x, y: savedBounds.y } : {}),
    ...(process.platform === "darwin"
      ? {
          titleBarStyle: "hiddenInset" as const,
          trafficLightPosition: { x: 16, y: 15 }
        }
      : {}),
    width: savedBounds?.width ?? 1220,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "../preload/index.cjs"),
      sandbox: true
    }
  });

  mainWindow = window;
  const rendererSenderId = window.webContents.id;
  window.webContents.once("destroyed", () =>
    agentOpenCoordinator.rendererDestroyed(rendererSenderId)
  );
  let rendererLoaded = false;
  window.webContents.on("did-finish-load", () => {
    rendererLoaded = true;
  });
  window.webContents.on("did-start-loading", () => {
    if (rendererLoaded) agentOpenCoordinator.rendererDestroyed(rendererSenderId);
  });
  window.webContents.on("render-process-gone", () =>
    agentOpenCoordinator.rendererDestroyed(rendererSenderId)
  );
  let didShowWindow = false;
  const showWindow = (): void => {
    if (didShowWindow || window.isDestroyed()) {
      return;
    }

    didShowWindow = true;
    if (windowPresentationMode === "inactive") {
      window.showInactive();
    } else {
      window.show();
    }
  };

  window.once("ready-to-show", showWindow);
  window.webContents.once("did-finish-load", showWindow);
  window.webContents.on("did-start-loading", () => {
    applicationMenuController?.setSelectedFileAvailable(false);
  });
  let pendingWindowStateSave: ReturnType<typeof setTimeout> | undefined;
  const persistWindowState = (): void => {
    if (pendingWindowStateSave) {
      clearTimeout(pendingWindowStateSave);
      pendingWindowStateSave = undefined;
    }

    if (
      !saveWindowState(windowStatePath, {
        bounds: window.getNormalBounds(),
        isFullScreen: window.isFullScreen(),
        isMaximized: window.isMaximized()
      })
    ) {
      console.warn("Failed to save the Difftray window state.");
    }
  };
  const scheduleWindowStatePersistence = (): void => {
    if (pendingWindowStateSave) {
      clearTimeout(pendingWindowStateSave);
    }
    pendingWindowStateSave = setTimeout(persistWindowState, 200);
  };
  window.on("enter-full-screen", persistWindowState);
  window.on("leave-full-screen", persistWindowState);
  window.on("maximize", persistWindowState);
  window.on("move", scheduleWindowStatePersistence);
  window.on("resize", scheduleWindowStatePersistence);
  window.on("unmaximize", persistWindowState);
  window.on("close", persistWindowState);
  window.on("closed", () => {
    if (mainWindow === window) {
      applicationMenuController?.setSelectedFileAvailable(false);
      mainWindow = undefined;
    }
  });
  if (savedWindowState?.isFullScreen) {
    window.setFullScreen(true);
  } else if (savedWindowState?.isMaximized) {
    window.maximize();
  }
  setTimeout(showWindow, 1_500);

  if (bootProjectPath) {
    const previouslyOpenProjectIds = new Set(
      getStorage()
        .listOpenProjects()
        .map((project) => project.id)
    );
    const result = await openRepositoryPaths([bootProjectPath]);
    const bootProject = result.projects[0];

    if (!bootProject) {
      throw new Error("Boot project is not inside a Git repository.");
    }

    if (!previouslyOpenProjectIds.has(bootProject.id)) {
      getStorage().upsertProjectTabOrder([
        bootProject.id,
        ...getStorage()
          .listOpenProjects()
          .map((project) => project.id)
          .filter((projectId) => projectId !== bootProject.id)
      ]);
    }
  }

  const rendererDevUrl = resolveRendererDevUrl(rendererDevUrlFromEnv, app.isPackaged);

  if (rendererDevUrl) {
    trustedRendererLocation = {
      kind: "dev",
      origin: new URL(rendererDevUrl).origin
    };
    await window.loadURL(rendererDevUrl);
  } else {
    const rendererFilePath = path.join(__dirname, "../renderer/index.html");

    trustedRendererLocation = {
      kind: "file",
      path: rendererFilePath
    };
    await window.loadFile(rendererFilePath);
  }

  showWindow();
};

app.on("web-contents-created", (_event, contents) => {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", (event) => {
    event.preventDefault();
  });
  contents.on("will-navigate", (event, navigationUrl) => {
    if (!isTrustedNavigationTarget(navigationUrl)) {
      event.preventDefault();
    }
  });
});

handleTrusted("agent:rendererReady", (event): void => {
  agentOpenCoordinator.rendererReady(event.sender.id);
});
handleTrusted("agent:acknowledgeOpen", (event, input: unknown): void => {
  agentOpenCoordinator.acknowledge(event.sender.id, {
    requestId: readStringProperty(input, "requestId"),
    projectId: readStringProperty(input, "projectId"),
    reviewTargetId: readStringProperty(input, "reviewTargetId"),
    status: readEnumProperty(input, "status", ["selected", "load_failed", "busy"])
  });
});
function cliInstaller() {
  return createCliInstaller({
    home: homedir(),
    resourcesPath: process.resourcesPath,
    profilePath: app.getPath("userData"),
    variant: resolvedAppRuntimeConfig?.flavor ?? "dev",
    packaged: app.isPackaged && process.platform === "darwin",
    profileOverride: Boolean(userDataPath),
    pathValue: process.env.PATH ?? "",
    uid: process.getuid?.() ?? -1
  });
}
let agentSkillInstaller: ReturnType<typeof createAgentSkillInstaller> | undefined;
let agentSkillInstallBusy = false;
function skillInstaller() {
  return (agentSkillInstaller ??= createAgentSkillInstaller({
    home: homedir(),
    resourcesPath: process.resourcesPath,
    packaged: app.isPackaged && process.platform === "darwin",
    profileOverride: Boolean(userDataPath),
    uid: process.getuid?.() ?? -1
  }));
}
handleTrusted("agents:getSetup", () => skillInstaller().getSetup());
handleTrusted("agents:installSkill", async (_event, input) => {
  const target = readEnumProperty(input, "target", ["claude", "codex", "pi", "other"]);
  const installer = skillInstaller();
  const setup = installer.getSetup();
  if (!setup.available) return setup;
  const status = setup.skills.find((item) => item.target === target);
  if (status?.kind === "unavailable") return setup;
  if (agentSkillInstallBusy)
    throw new Error("A skill installation is already in progress.");
  agentSkillInstallBusy = true;
  try {
    if (target === "other" && status?.kind !== "repairable") {
      const selection = await dialog.showOpenDialog({
        title: "Choose your agent's skills directory",
        buttonLabel: "Install skill",
        defaultPath: status?.destination ? path.dirname(status.destination) : homedir(),
        properties: ["openDirectory", "createDirectory"]
      });
      if (selection.canceled || !selection.filePaths[0]) return installer.getSetup();
      return installer.install(target, selection.filePaths[0]);
    }
    return installer.install(target);
  } finally {
    agentSkillInstallBusy = false;
  }
});
handleTrusted("agents:check", () => {
  if (!app.isPackaged || process.platform !== "darwin")
    return { status: "failed", message: UNPACKAGED_NOTE };
  return checkAgentConnection({
    resourcesPath: process.resourcesPath,
    profilePath: app.getPath("userData"),
    profileOverride: Boolean(userDataPath),
    env: process.env,
    execFile: promisify(execFile)
  });
});
handleTrusted("agents:openGuide", () => shell.openExternal(GUIDE_URL));
handleTrusted("cli:getInstallStatus", (): CliInstallStatus => cliInstaller().getStatus());
handleTrusted("cli:install", (): CliInstallStatus => cliInstaller().install());
// Unpackaged builds report Electron's own version, so name them instead.
handleTrusted("app:version", () => (app.isPackaged ? app.getVersion() : "development"));
handleTrusted("app:setSelectedFileAvailable", (_event, input): void => {
  applicationMenuController?.setSelectedFileAvailable(
    readBooleanProperty(input, "available")
  );
});
handleTrusted("external:openStore", async (_event, store): Promise<void> => {
  const url = externalStoreUrl(store);

  if (!url) {
    throw new Error("Unknown external store.");
  }

  await shell.openExternal(url);
});
handleTrusted("external:copyStoreLink", (_event, store): void => {
  const url = externalStoreUrl(store);

  if (!url) {
    throw new Error("Unknown external store.");
  }

  void clipboard.writeText(url);
});
handleTrusted("updates:getPhase", (): UpdatePhase => updateState.phase);
handleTrusted("updates:checkNow", async (): Promise<UpdatePhase> => {
  await checkForUpdatesNow();

  return updateState.phase;
});
handleTrusted("updates:installAndRelaunch", async (): Promise<void> => {
  if (resolvedAppRuntimeConfig?.variant !== "production") {
    return;
  }

  try {
    const autoUpdater = await loadAutoUpdater();

    autoUpdater.quitAndInstall();
  } catch (caughtError) {
    console.error("autoUpdater quitAndInstall failed", caughtError);
  }
});
handleTrusted("editors:listInstalled", async (): Promise<readonly EditorPresetView[]> =>
  listInstalledEditorPresetViews()
);
handleTrusted("settings:getApp", (): AppSettingsView =>
  appSettingsView(getStorage().getAppSettings())
);
handleTrusted(
  "settings:updateApp",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<AppSettingsView> => {
    const previousSettings = getStorage().getAppSettings();
    const autoCollapseHunksOver = readNumberProperty(input, "autoCollapseHunksOver");
    const companionEnabled = readBooleanProperty(input, "companionEnabled");
    const companionPort = readNumberProperty(input, "companionPort");
    const defaultDiffMode = readEnumProperty(input, "defaultDiffMode", [
      "split",
      "unified"
    ]);
    const showGeneratedFiles = readBooleanProperty(input, "showGeneratedFiles");
    const hideWhitespaceOnlyChanges = readBooleanProperty(
      input,
      "hideWhitespaceOnlyChanges"
    );
    const renderMatchingFiles = readBooleanProperty(input, "renderMatchingFiles");
    const notifyOnDrift = readBooleanProperty(input, "notifyOnDrift");
    const reviewResetTrigger = readEnumProperty(input, "reviewResetTrigger", [
      "commit_sha",
      "diff_content",
      "line_count"
    ]);
    const editorMode = readEnumProperty(input, "editorMode", ["preset", "system"]);
    const editorCommand = readOptionalStringProperty(input, "editorCommand");
    const editorArgs = readOptionalStringProperty(input, "editorArgs");
    const editorArgList = readOptionalStringArrayProperty(input, "editorArgList");
    const themeMode = readEnumProperty(input, "themeMode", ["dark", "light", "system"]);
    const wrapDiffLines = readBooleanProperty(input, "wrapDiffLines");
    const showSinceReview = readBooleanProperty(input, "showSinceReview");
    const settings: AppSettingsRecord = {
      autoCollapseHunksOver,
      companionEnabled,
      companionPort,
      defaultDiffMode,
      ...(editorMode === "preset"
        ? {
            editorLaunchConfig: editorConfigFromInput(
              editorCommand,
              editorArgList ?? editorArgs
            )
          }
        : {}),
      hideWhitespaceOnlyChanges,
      renderMatchingFiles,
      notifyOnDrift,
      reviewResetTrigger,
      showGeneratedFiles,
      showSinceReview,
      themeMode,
      wrapDiffLines
    };

    getStorage().upsertAppSettings(settings);
    await syncCompanionLifecycleWithSettings();

    if (previousSettings.showGeneratedFiles !== settings.showGeneratedFiles) {
      for (const project of getStorage().listRecentProjects()) {
        notifyCompanionWorkspaceChanged(project.id, "filesystem");
      }
    }

    return appSettingsView(getStorage().getAppSettings());
  }
);
handleTrusted("companion:getState", (): CompanionStateView => {
  return companionStateView();
});
handleTrusted(
  "companion:setEnabled",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<CompanionStateView> => {
    const enabled = readBooleanProperty(input, "enabled");
    const currentSettings = getStorage().getAppSettings();

    getStorage().upsertAppSettings({
      ...currentSettings,
      companionEnabled: enabled
    });
    await syncCompanionLifecycleWithSettings();
    emitCompanionStateChanged();

    return companionStateView();
  }
);
handleTrusted("companion:startPairing", (): CompanionPairingStateView => {
  if (getCompanionLifecycleController().state.status !== "running") {
    throw new Error("Companion server is not running.");
  }

  const session = getCompanionAuthManager().startPairing();
  const pairing = companionPairingStateView(session);

  emitCompanionStateChanged();

  return pairing;
});
handleTrusted("companion:cancelPairing", (): CompanionStateView => {
  getCompanionAuthManager().cancelPairing();
  emitCompanionStateChanged();

  return companionStateView();
});
handleTrusted(
  "companion:respondToPairRequest",
  (_event: IpcMainInvokeEvent, input: unknown): CompanionStateView => {
    const id = readStringProperty(input, "id");
    const approved = readBooleanProperty(input, "approved");

    if (approved) {
      getCompanionAuthManager().approvePairRequest(id);
    } else {
      getCompanionAuthManager().denyPairRequest(id);
    }

    emitCompanionStateChanged();

    return companionStateView();
  }
);
handleTrusted(
  "companion:revokeDevice",
  (_event: IpcMainInvokeEvent, input: unknown): CompanionStateView => {
    const id = readStringProperty(input, "id");

    revokeCompanionDeviceEverywhere(id);

    return companionStateView();
  }
);
handleTrusted("companion:openLocalNetworkSettings", async (): Promise<void> => {
  await shell.openExternal(macLocalNetworkSettingsUrl);
});
handleTrusted("projects:listRecent", () => listAvailableRecentProjectViews());
handleTrusted("projects:listKnown", () =>
  projectViewsWithLabels(
    getStorage()
      .listKnownProjects()
      .map((project) => projectView(project)),
    worktreeLabelProjection()
  )
);
handleTrusted("repositories:listCatalog", () => {
  const catalog = getStorage().listRepositoryCatalog();
  setImmediate(queueStaleRepositoryScans);
  return catalog;
});
handleTrusted("repositories:listSearchRoots", () => {
  const roots = getStorage()
    .listRepositorySearchRoots()
    .map((root) => ({
      ...root,
      repositoryCount: getStorage().countAvailableRepositoriesForRoot(root.id),
      scanning: repositoryScans.has(root.id)
    }));
  setImmediate(queueStaleRepositoryScans);
  return roots;
});
handleTrusted("repositories:listSearchRootSuggestions", () =>
  repositorySearchRootSuggestions()
);
// Resolves to the approved folder's stored path, so the renderer can show that
// folder's scan results, or null when the dialog is cancelled.
handleTrusted("repositories:addSearchRoot", async (): Promise<string | null> => {
  const options: OpenDialogOptions = {
    buttonLabel: "Scan for Repositories",
    message: "Choose a folder to search for Git repositories.",
    properties: ["openDirectory"],
    title: "Scan a folder for repositories"
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  const rootPath = result.filePaths[0];
  if (!result.canceled && rootPath) {
    const root = getStorage().addRepositorySearchRoot(rootPath);
    void scanRepositoryRoot(root.id).catch(() => undefined);
    return root.path;
  }
  return null;
});
handleTrusted(
  "repositories:addSuggestedSearchRoot",
  (_event: IpcMainInvokeEvent, input: unknown): void => {
    const suggestionId = readStringProperty(input, "suggestionId");
    const suggestion = repositorySearchRootSuggestions().find(
      (candidate) => candidate.id === suggestionId
    );
    if (!suggestion) {
      throw new Error("Repository search folder suggestion is no longer available.");
    }
    const root = getStorage().addRepositorySearchRoot(suggestion.path);
    void scanRepositoryRoot(root.id).catch(() => undefined);
  }
);
handleTrusted(
  "repositories:refreshSearchRoot",
  (_event: IpcMainInvokeEvent, input: unknown): void => {
    void scanRepositoryRoot(readStringProperty(input, "rootId")).catch(() => undefined);
  }
);
handleTrusted("repositories:refreshAll", (): void => {
  for (const root of getStorage()
    .listRepositorySearchRoots()
    .filter((candidate) => candidate.enabled)) {
    void scanRepositoryRoot(root.id).catch(() => undefined);
  }
});
handleTrusted("repositories:cancelScan", (_event, input: unknown): void => {
  repositoryScans.get(readStringProperty(input, "rootId"))?.controller.abort();
});
handleTrusted("repositories:removeSearchRoot", (_event, input: unknown): void => {
  const rootId = readStringProperty(input, "rootId");
  repositoryScans.get(rootId)?.controller.abort();
  getStorage().removeRepositorySearchRoot(rootId);
});
handleTrusted(
  "repositories:openCatalogEntry",
  async (
    event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<ReviewWorkspaceView | null> => {
    const entry = getStorage().getRepositoryCatalogEntry(
      readStringProperty(input, "repositoryId")
    );
    if (!entry?.available) {
      throw new Error("Repository is no longer available.");
    }
    const root = getStorage()
      .listRepositorySearchRoots()
      .find((candidate) => candidate.id === entry.rootId && candidate.enabled);
    if (!root || !isCatalogPathAuthorized(root.path, entry.path)) {
      throw new Error("Repository is no longer available.");
    }
    const validatedPath = await validatedAuthorizedCatalogRepositoryPath(
      root.path,
      entry.path
    );
    if (!validatedPath) throw new Error("Repository is no longer available.");
    const result = await openRepositoryPaths([validatedPath]);
    const project = result.projects[0];
    return project
      ? loadProjectWorkspace(
          project.id,
          projectLoadProgressReporter(event.sender, project.id)
        )
      : Promise.reject(new Error("Repository is no longer available."));
  }
);
handleTrusted(
  "repositories:openCatalogEntries",
  async (
    event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<ReviewWorkspaceView | null> => {
    const repositoryIds = readStringArrayProperty(input, "repositoryIds");
    if (repositoryIds.length === 0 || repositoryIds.length > 100) return null;
    const paths: string[] = [];
    for (const repositoryId of new Set(repositoryIds)) {
      const entry = getStorage().getRepositoryCatalogEntry(repositoryId);
      if (!entry?.available) continue;
      const root = getStorage()
        .listRepositorySearchRoots()
        .find((candidate) => candidate.id === entry.rootId && candidate.enabled);
      if (root && isCatalogPathAuthorized(root.path, entry.path)) {
        const validatedPath = await validatedAuthorizedCatalogRepositoryPath(
          root.path,
          entry.path
        );
        if (validatedPath) paths.push(validatedPath);
      }
    }
    const result = await openRepositoryPaths(paths);
    const first = result.projects[0];
    return first
      ? loadProjectWorkspace(
          first.id,
          projectLoadProgressReporter(event.sender, first.id)
        )
      : null;
  }
);
handleTrusted(
  "repositories:openPickerEntries",
  async (
    event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<ReviewWorkspaceView | null> => {
    const knownProjectIds = readStringArrayProperty(input, "knownProjectIds");
    const repositoryIds = readStringArrayProperty(input, "repositoryIds");
    if (knownProjectIds.length + repositoryIds.length > 100) return null;
    if (knownProjectIds.length + repositoryIds.length === 0) return null;
    const paths = knownProjectIds
      .map((id) => getStorage().getProject(id)?.path)
      .filter((pathName): pathName is string => Boolean(pathName));
    for (const repositoryId of new Set(repositoryIds)) {
      const entry = getStorage().getRepositoryCatalogEntry(repositoryId);
      if (!entry?.available) continue;
      const root = getStorage()
        .listRepositorySearchRoots()
        .find((candidate) => candidate.id === entry.rootId && candidate.enabled);
      if (root && isCatalogPathAuthorized(root.path, entry.path)) {
        const validatedPath = await validatedAuthorizedCatalogRepositoryPath(
          root.path,
          entry.path
        );
        if (validatedPath) paths.push(validatedPath);
      }
    }
    const result = await openRepositoryPaths(paths);
    const first = result.projects[0];
    return first
      ? loadProjectWorkspace(
          first.id,
          projectLoadProgressReporter(event.sender, first.id)
        )
      : null;
  }
);
handleTrusted(
  "projects:saveTabOrder",
  (_event: IpcMainInvokeEvent, input: unknown): void => {
    const projectIds = readStringArrayProperty(input, "projectIds");
    const storage = getStorage();
    const openProjects = storage.listOpenProjects();

    storage.upsertProjectTabOrder(reconcileProjectTabOrder(openProjects, projectIds));
  }
);
handleTrusted(
  "projects:getReviewSummary",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<ProjectReviewSummaryView | null> => {
    const projectId = readStringProperty(input, "projectId");

    return loadProjectReviewSummaryIfAvailable(projectId);
  }
);
handleTrusted(
  "projects:listBranchRefs",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<readonly string[]> => {
    const projectId = readStringProperty(input, "projectId");

    return listBranchRefsForProject(projectId);
  }
);
handleTrusted(
  "projects:listRecentCommits",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<Awaited<ReturnType<typeof listRecentCommits>>> => {
    const projectId = readStringProperty(input, "projectId");

    return listRecentCommitsForProject(projectId);
  }
);
handleTrusted(
  "projects:close",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<readonly RecentProjectView[]> => {
    const projectId = readStringProperty(input, "projectId");

    closeProjectTab(projectId);
    await getProjectWatchService().stopProject(projectId);

    return listAvailableRecentProjectViews();
  }
);
handleTrusted(
  "projects:forget",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<readonly RecentProjectView[]> => {
    const projectId = readStringProperty(input, "projectId");

    invalidateCompanionWorkspace(projectId);
    getStorage().forgetProject(projectId);
    getProjectSummaryCoordinator().cancel(projectId);
    await getProjectWatchService().stopProject(projectId);
    companionProjectList?.remove(projectId);
    broadcastCompanionWorkspaceChanged(projectId, "filesystem");

    return listAvailableRecentProjectViews();
  }
);
handleTrusted("projects:open", async (event: IpcMainInvokeEvent) =>
  openProjectFromDialog(event.sender)
);
handleTrusted(
  "projects:openPaths",
  async (
    event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<ReviewWorkspaceView | null> => {
    const paths = readStringArrayProperty(input, "paths");
    if (paths.length > 100) throw new Error("Open at most 100 repositories at once.");
    const result = await openRepositoryPaths(paths);
    if (paths.length > 1) void showRepositoryOpenSummary(result);
    await offerDroppedFoldersAsSearchRoots(
      result.failures.map((failure) => failure.selectedPath)
    );
    const project = result.projects[0];

    return project
      ? loadProjectWorkspace(
          project.id,
          projectLoadProgressReporter(event.sender, project.id)
        )
      : null;
  }
);
handleTrusted("repositories:previewDroppedPaths", async (_event, input: unknown) =>
  previewDroppedRepositoryPaths(boundedRepositoryBatch(input, "paths"))
);
handleTrusted(
  "repositories:openDroppedPreview",
  async (event: IpcMainInvokeEvent, input: unknown) => {
    const candidateIds = readStringArrayProperty(input, "candidateIds");
    if (candidateIds.length > 100) {
      throw new Error("Open at most 100 repositories at once.");
    }
    const rememberSearchFolders = readBooleanProperty(input, "rememberSearchFolders");
    const selected = candidateIds
      .map((id) => droppedRepositoryCandidates.get(id))
      .filter(
        (
          candidate
        ): candidate is { readonly path: string; readonly searchRootPath?: string } =>
          Boolean(candidate)
      );
    droppedRepositoryCandidates.clear();
    if (rememberSearchFolders) {
      rememberDroppedRepositorySearchRoots(selected, {
        isDirectory: (pathName) => statSync(pathName).isDirectory(),
        remember: (rootPath) => {
          const root = getStorage().addRepositorySearchRoot(rootPath);
          void scanRepositoryRoot(root.id).catch(() => undefined);
        }
      });
    }
    const result = await openRepositoryPaths(selected.map((candidate) => candidate.path));
    const first = result.projects[0];
    return first
      ? loadProjectWorkspace(
          first.id,
          projectLoadProgressReporter(event.sender, first.id)
        )
      : null;
  }
);
handleTrusted(
  "projects:openKnown",
  async (
    event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<ReviewWorkspaceView | null> => {
    const projectId = readStringProperty(input, "projectId");
    const knownProject = getStorage().getProject(projectId);

    if (!knownProject) throw new Error("Repository is no longer available.");

    const validatedPath = await validatedCatalogRepositoryPath(knownProject.path);
    if (!validatedPath) throw new Error("Repository is no longer available.");

    const result = await openRepositoryPaths([validatedPath]);
    const project = result.projects[0];

    return project
      ? loadProjectWorkspace(
          project.id,
          projectLoadProgressReporter(event.sender, project.id)
        )
      : Promise.reject(new Error("Repository is no longer available."));
  }
);
handleTrusted(
  "projects:listWorktrees",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<readonly RepositoryWorktreeView[]> =>
    repositoryWorktreeService().list(readStringProperty(input, "projectId"))
);
handleTrusted("projects:copyPath", (_event: IpcMainInvokeEvent, input: unknown): void => {
  copyStoredProjectPath(readStringProperty(input, "projectId"), {
    findProject: (projectId) => getStorage().getProject(projectId),
    writeText: (projectPath) => {
      void clipboard.writeText(projectPath);
    }
  });
});
handleTrusted(
  "projects:setWorktreeLabel",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<RepositoryWorktreeView> =>
    repositoryWorktreeService().setLabel(
      readStringProperty(input, "projectId"),
      readStringProperty(input, "worktreeId"),
      readUnknownProperty(input, "label")
    )
);
handleTrusted(
  "projects:copyWorktreePath",
  async (event: IpcMainInvokeEvent, input: unknown): Promise<void> => {
    await copyWorktreePath(
      event.sender,
      readStringProperty(input, "projectId"),
      readStringProperty(input, "worktreeId")
    );
  }
);
handleTrusted(
  "projects:openWorktree",
  async (event: IpcMainInvokeEvent, input: unknown): Promise<ReviewWorkspaceView> => {
    const project = await repositoryWorktreeService().open(
      readStringProperty(input, "projectId"),
      readStringProperty(input, "worktreeId")
    );

    return loadProjectWorkspace(
      project.id,
      projectLoadProgressReporter(event.sender, project.id)
    );
  }
);
handleTrusted(
  "projects:openInFinder",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<void> => {
    const projectId = readStringProperty(input, "projectId");

    await openStoredProjectDirectory(projectId, {
      findProject: (storedProjectId) => getStorage().getProject(storedProjectId),
      openPath: (projectPath) => shell.openPath(projectPath)
    });
  }
);
handleTrusted(
  "projects:load",
  async (
    event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<ReviewWorkspaceView | null> => {
    const projectId = readStringProperty(input, "projectId");
    const reportProgress = readOptionalBooleanProperty(input, "reportProgress") ?? true;

    return loadProjectWorkspaceIfAvailable(
      projectId,
      reportProgress ? projectLoadProgressReporter(event.sender, projectId) : undefined
    );
  }
);
handleTrusted(
  "projects:updateDiffTarget",
  async (event: IpcMainInvokeEvent, input: unknown): Promise<ReviewWorkspaceView> => {
    const projectId = readStringProperty(input, "projectId");
    const mode = readEnumProperty(input, "mode", ["branch", "commit", "working_tree"]);
    const reportProgress = projectLoadProgressReporter(event.sender, projectId);
    const target =
      mode === "branch"
        ? ({
            mode,
            ref: readStringProperty(input, "baseRefName")
          } satisfies DiffTargetBody)
        : mode === "commit"
          ? ({
              mode,
              ref: readStringProperty(input, "commitRef")
            } satisfies DiffTargetBody)
          : ({ mode } satisfies DiffTargetBody);

    const workspace = await updateProjectDiffTarget(projectId, target, reportProgress);

    notifyCompanionWorkspaceChanged(projectId, "diff_target");

    return workspace;
  }
);
handleTrusted(
  "settings:getProject",
  (_event: IpcMainInvokeEvent, input: unknown): ProjectSettingsView => {
    const projectId = readStringProperty(input, "projectId");

    assertStoredProject(projectId);

    return settingsView(getStorage().getProjectSettings(projectId));
  }
);
handleTrusted(
  "settings:updateProject",
  (_event: IpcMainInvokeEvent, input: unknown): ProjectSettingsView => {
    const projectId = readStringProperty(input, "projectId");
    const fileListCollapsed = readBooleanProperty(input, "fileListCollapsed");
    const fileListWidth = readNumberProperty(input, "fileListWidth");

    assertStoredProject(projectId);

    const settings: ProjectSettingsRecord = {
      fileListCollapsed,
      fileListWidth,
      projectId
    };

    getStorage().upsertProjectSettings(settings);

    return settingsView(getStorage().getProjectSettings(projectId));
  }
);
handleTrusted(
  "reviews:markFileReviewed",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<MarkReviewedResult> => {
    const projectId = readStringProperty(input, "projectId");
    const reviewTargetId = readStringProperty(input, "reviewTargetId");
    const path = readStringProperty(input, "path");
    const displayedDiffHash = readStringProperty(input, "displayedDiffHash");

    const result = await markProjectFileReviewed({
      displayedDiffHash,
      path,
      projectId,
      reviewTargetId
    });

    if (result.status === "marked") {
      notifyCompanionWorkspaceChanged(projectId, "review_state");
    }

    return result;
  }
);
handleTrusted(
  "reviews:unmarkFileReviewed",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<UnmarkReviewedResult> => {
    const projectId = readStringProperty(input, "projectId");
    const reviewTargetId = readStringProperty(input, "reviewTargetId");
    const path = readStringProperty(input, "path");
    const displayedDiffHash = readStringProperty(input, "displayedDiffHash");

    const result = await unmarkProjectFileReviewed({
      displayedDiffHash,
      path,
      projectId,
      reviewTargetId
    });

    if (result.status === "unmarked") {
      notifyCompanionWorkspaceChanged(projectId, "review_state");
    }

    return result;
  }
);
handleTrusted(
  "comments:create",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<CreateReviewCommentResult> => {
    const projectId = readStringProperty(input, "projectId");
    const reviewTargetId = readStringProperty(input, "reviewTargetId");
    const path = readStringProperty(input, "path");
    const displayedDiffHash = readStringProperty(input, "displayedDiffHash");
    const side = readEnumProperty(input, "side", ["additions", "deletions"]);
    const lineStart = readNumberProperty(input, "lineStart");
    const lineEnd = readNumberProperty(input, "lineEnd");
    const body = readStringProperty(input, "body");

    const result = await createProjectReviewComment({
      body,
      diffHash: displayedDiffHash,
      lineEnd,
      lineStart,
      path,
      projectId,
      reviewTargetId,
      side
    });

    if (result.status === "created") {
      notifyCompanionWorkspaceChanged(projectId, "comments");
    }

    return result;
  }
);
handleTrusted(
  "comments:update",
  (_event: IpcMainInvokeEvent, input: unknown): UpdateReviewCommentResult => {
    const id = readStringProperty(input, "id");
    const storedComment = getStorage().getReviewComment(id);
    const result = updateProjectReviewComment({
      body: readStringProperty(input, "body"),
      id
    });

    if (result.status === "updated" && storedComment) {
      notifyCompanionWorkspaceChanged(storedComment.projectId, "comments");
    }

    return result;
  }
);
handleTrusted(
  "comments:delete",
  (_event: IpcMainInvokeEvent, input: unknown): DeleteReviewCommentResult => {
    const id = readStringProperty(input, "id");
    const storedComment = getStorage().getReviewComment(id);
    const result = deleteProjectReviewComment(id);

    if (result.status === "deleted" && storedComment) {
      notifyCompanionWorkspaceChanged(storedComment.projectId, "comments");
    }

    return result;
  }
);
handleTrusted(
  "comments:copyReport",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<CopyReviewCommentsReportResult> => {
    const projectId = readStringProperty(input, "projectId");
    const reviewTargetId = readStringProperty(input, "reviewTargetId");
    const expectedCommentIds =
      readOptionalStringArrayProperty(input, "expectedCommentIds") ?? [];
    const expectedReviewNoteUpdatedAt =
      readOptionalStringProperty(input, "expectedReviewNoteUpdatedAt") ?? null;
    const workspace = await loadProjectWorkspace(projectId);
    const allComments = [...workspace.comments, ...(workspace.fileComments ?? [])];
    const activeReviewNote = activeReviewNoteView(workspace);

    if (
      workspace.reviewTarget.id !== reviewTargetId ||
      !sameCommentIds(allComments, expectedCommentIds) ||
      (activeReviewNote?.updatedAt ?? null) !== expectedReviewNoteUpdatedAt
    ) {
      return {
        reason: "stale_diff",
        status: "rejected"
      };
    }

    void clipboard.writeText(await formatProjectCommentsReport(projectId, workspace));

    return {
      commentCount: allComments.length,
      hasReviewNote: activeReviewNote !== null,
      status: "copied"
    };
  }
);
handleTrusted(
  "fileComments:create",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<CreateReviewFileCommentResult> => {
    const projectId = readStringProperty(input, "projectId");
    const result = await createProjectReviewFileComment({
      body: readStringProperty(input, "body"),
      diffHash: readStringProperty(input, "displayedDiffHash"),
      path: readStringProperty(input, "path"),
      projectId,
      reviewTargetId: readStringProperty(input, "reviewTargetId")
    });

    if (result.status === "created") {
      notifyCompanionWorkspaceChanged(projectId, "comments");
    }

    return result;
  }
);
handleTrusted(
  "fileComments:update",
  (_event: IpcMainInvokeEvent, input: unknown): UpdateReviewFileCommentResult => {
    const id = readStringProperty(input, "id");
    const storedComment = getStorage().getReviewFileComment(id);
    const result = updateProjectReviewFileComment({
      body: readStringProperty(input, "body"),
      id
    });

    if (result.status === "updated" && storedComment) {
      notifyCompanionWorkspaceChanged(storedComment.projectId, "comments");
    }

    return result;
  }
);
handleTrusted(
  "fileComments:delete",
  (_event: IpcMainInvokeEvent, input: unknown): DeleteReviewFileCommentResult => {
    const id = readStringProperty(input, "id");
    const storedComment = getStorage().getReviewFileComment(id);
    const result = deleteProjectReviewFileComment(id);

    if (result.status === "deleted" && storedComment) {
      notifyCompanionWorkspaceChanged(storedComment.projectId, "comments");
    }

    return result;
  }
);
handleTrusted(
  "reviewNote:save",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<SaveReviewNoteResult> => {
    const projectId = readStringProperty(input, "projectId");
    const result = await saveProjectReviewNote({
      body: readStringProperty(input, "body"),
      projectId,
      reviewTargetId: readStringProperty(input, "reviewTargetId")
    });

    if (result.status === "saved") {
      notifyCompanionWorkspaceChanged(projectId, "comments");
    }

    return result;
  }
);
handleTrusted(
  "reviewNote:setDismissed",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<SetReviewNoteDismissedResult> => {
    const projectId = readStringProperty(input, "projectId");
    const result = await setProjectReviewNoteDismissed({
      dismissed: readBooleanProperty(input, "dismissed"),
      projectId,
      reviewTargetId: readStringProperty(input, "reviewTargetId")
    });

    if (result.status === "updated") {
      notifyCompanionWorkspaceChanged(projectId, "comments");
    }

    return result;
  }
);
handleTrusted(
  "reviewNote:delete",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<DeleteReviewNoteResult> => {
    const projectId = readStringProperty(input, "projectId");
    const result = await deleteProjectReviewNote({
      projectId,
      reviewTargetId: readStringProperty(input, "reviewTargetId")
    });

    if (result.status === "deleted") {
      notifyCompanionWorkspaceChanged(projectId, "comments");
    }

    return result;
  }
);
handleTrusted(
  "files:openInEditor",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<OpenFileInEditorResult> => {
    const projectId = readStringProperty(input, "projectId");
    const pathName = readStringProperty(input, "path");

    return openFileInEditor(projectId, pathName);
  }
);
handleTrusted(
  "files:showInFinder",
  async (_event: IpcMainInvokeEvent, input: unknown): Promise<OpenFileInEditorResult> => {
    const projectId = readStringProperty(input, "projectId");
    const pathName = readStringProperty(input, "path");

    return showFileInFinder(projectId, pathName);
  }
);
handleTrusted(
  "files:loadDiff",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<ReviewFileDiffContentView | null> => {
    const projectId = readStringProperty(input, "projectId");
    const pathName = readStringProperty(input, "path");
    const expectedReviewTargetId = readOptionalStringProperty(
      input,
      "expectedReviewTargetId"
    );

    const diff = await loadProjectFileDiffForCompanion(projectId, pathName);

    return displayedFileDiffContent(diff, expectedReviewTargetId);
  }
);
handleTrusted(
  "files:loadReviewedBaseline",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<ReviewedBaselineView | null> => {
    const projectId = readStringProperty(input, "projectId");
    const pathName = readStringProperty(input, "path");
    const expectedReviewTargetId = readStringProperty(input, "expectedReviewTargetId");
    const diffHash = readStringProperty(input, "diffHash");
    const previousPath = readOptionalStringProperty(input, "previousPath");

    return loadProjectReviewedBaseline(
      projectId,
      pathName,
      previousPath,
      expectedReviewTargetId,
      diffHash
    );
  }
);
handleTrusted(
  "files:loadImage",
  async (
    _event: IpcMainInvokeEvent,
    input: unknown
  ): Promise<FileImageResponse | null> => {
    const projectId = readStringProperty(input, "projectId");
    const pathName = readStringProperty(input, "path");
    const diffHash = readStringProperty(input, "diffHash");
    const previousPath = readOptionalStringProperty(input, "previousPath");
    const side = readStringProperty(input, "side");
    const status = readEnumProperty(input, "status", [
      "added",
      "deleted",
      "mode_changed",
      "modified",
      "renamed"
    ]);

    if (side !== "new" && side !== "old") {
      throw new Error("Invalid image side");
    }

    return loadProjectFileImage(
      projectId,
      pathName,
      side,
      diffHash,
      previousPath,
      status
    );
  }
);

// Configure paths before Electron becomes ready so Chromium and renderer processes
// inherit the same user-data directory from the beginning of app startup.
configureAppRuntime();

app.on("before-quit", () => {
  isQuitting = true;
  void agentControlServer
    ?.close()
    .catch((error: unknown) => console.error("Agent service shutdown failed", error));
  agentControlServer = undefined;
  pendingProjectWatcherSync = undefined;
  for (const { controller } of repositoryScans.values()) {
    controller.abort();
  }
  repositoryScans.clear();
  void companionLifecycleController?.stop();
  companionLifecycleController = undefined;
  companionWorkspaceChangeBroadcaster?.dispose();
  companionWorkspaceChangeBroadcaster = undefined;
  companionProjectList = undefined;
  const watcherServiceToClose = projectWatchService;
  projectWatchService = undefined;
  if (watcherServiceToClose) {
    void watcherServiceToClose.close().catch((caughtError: unknown) => {
      console.error("Failed to close project watchers during shutdown", caughtError);
    });
  }
  updateCheckScheduler?.stop();
  updateCheckScheduler = undefined;
  applicationMenuController?.dispose();
  applicationMenuController = undefined;
  storage?.close();
  storage = undefined;
});

// On macOS the app keeps running without a window, so a worktree deleted
// meanwhile is noticed when the user comes back.
app.on("browser-window-focus", () => {
  if (!hasProfileLock || isQuitting || !storage) return;
  try {
    listAvailableRecentProjects();
  } catch (caughtError) {
    console.error("Failed to close vanished projects", caughtError);
  }
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

const ensureReviewWindow = createAgentWindowEnsurer({
  ready: () => servicesReady,
  hasWindow: () => Boolean(mainWindow && !mainWindow.isDestroyed()),
  createWindow: async () => {
    if (!isQuitting) await createMainWindow();
  }
});
async function activateReviewWindow(): Promise<void> {
  const available = () => hasProfileLock && !isQuitting;
  if (!available()) return;
  await ensureReviewWindow();
  if (!available()) return;
  if (mainWindow?.isMinimized()) mainWindow.restore();
  if (windowPresentationMode === "inactive") {
    mainWindow?.showInactive();
  } else {
    mainWindow?.show();
    mainWindow?.focus();
  }
  scheduleAutoUpdaterWiring();
}
app.on("activate", () => {
  void activateReviewWindow();
});
app.on("second-instance", (_event, _argv, _cwd, additionalData) => {
  if (!isBackgroundAgentLaunch(additionalData)) {
    void app.whenReady().then(activateReviewWindow);
    return;
  }
  // The CLI launches the app when it finds no endpoint, so this one's may be gone.
  void agentControlServer?.republish().catch((error: unknown) => {
    console.error("Failed to republish the agent endpoint", error);
  });
});

const servicesReady = app.whenReady().then(async () => {
  if (!hasProfileLock || isQuitting) return;
  installApplicationMenu();
  await bootstrapDevStorageFromProduction();
  getStorage();
  void purgeExpiredLearnReports({ userDataPath: app.getPath("userData") }).catch(
    (error: unknown) => console.error("Failed to purge expired learn reports", error)
  );
  await syncCompanionLifecycleWithSettings();
  const runtime = resolvedAppRuntimeConfig;
  if (!runtime) throw new Error("Application runtime was not configured.");
  const identity = {
    appVersion: app.getVersion(),
    protocolVersion: CLI_PROTOCOL_VERSION as 1,
    instanceId: randomUUID(),
    profilePath: app.getPath("userData"),
    appId: runtime.appId,
    flavor: runtime.flavor,
    executablePath: realpathSync(process.execPath)
  };
  const agentReads = createAgentReviewService(
    getStorage(),
    createReviewContextService(getStorage(), {
      refreshProjectRepository: refreshStoredProjectRepository,
      isFollowHeld: () => agentOpenCoordinator.isOpening(),
      onFollowed: notifySelectionFollowed
    })
  );
  const agentExports = createAgentExportService(getStorage(), {
    contexts: agentReads.contexts
  });
  const agentFeedback = createAgentFeedbackService(getStorage(), {
    contexts: agentReads.contexts,
    onCommitted: notifyReviewFeedbackChanged
  });
  const learnReports = createLearnReportService({
    history: createLearnHistoryService({ storage: getStorage() }),
    userDataPath: app.getPath("userData")
  });
  const learnMarks = createLearnMarkService({ storage: getStorage() });
  agentControlServer = await startAgentControlServer({
    identity,
    hasProfileLock: true,
    // before-quit only closes an assigned server; a quit during startup must
    // not publish an endpoint that nothing will close.
    beforePublish: () =>
      quitStarted()
        ? Promise.reject(
            new AgentProtocolError("app_unavailable", "Desktop is quitting.")
          )
        : Promise.resolve(),
    dispatch: async (request, signal) => {
      if (request.method === "hello") return identity;
      if (request.method === "review.inspect") return agentReads.inspect(request.params);
      if (request.method === "review.files") return agentReads.files(request.params);
      if (request.method === "review.file") return agentReads.file(request.params);
      if (request.method === "review.feedback")
        return agentReads.feedback(request.params);
      if (request.method === "review.export") return agentExports.export(request.params);
      if (request.method === "feedback.submit")
        return agentFeedback.submit(request.params);
      if (request.method === "learn.report")
        return learnReports.write({ ...request.params, signal });
      if (request.method === "learn.mark") return learnMarks.mark(request.params);
      if (request.method === "worktree.label.set")
        return setAgentWorktreeLabel(
          worktreeLabelService(),
          request.params,
          (candidate, label) =>
            worktreeView(
              // The CLI has no source project, so no worktree is "current".
              { ...candidate, current: false },
              new Set(
                getStorage()
                  .listOpenProjects()
                  .map((project) => path.normalize(project.path))
              ),
              getWorktreeChangeCountCoordinator().get(candidate.path),
              label ?? undefined
            )
        );
      let result:
        { projectId: string; repoPath: string; target: ReviewTarget } | undefined;
      await agentOpenCoordinator.open({
        requestId: request.id,
        signal,
        prepare: async (openSignal) => {
          const prepared = await prepareAgentOpen(
            request.params.repoPath,
            request.params.selector,
            openSignal,
            {
              selectedFor: (canonicalPath) => {
                const known = getStorage().getProjectByPath(canonicalPath);
                return known ? selectedReviewSelector(known) : undefined;
              }
            }
          );
          assertAgentOpenActive(openSignal);
          const opened = await openRepositoryPaths([prepared.repoPath]);
          assertAgentOpenActive(openSignal);
          const project = opened.projects.find(
            (entry) => entry.path === prepared.repoPath
          );
          if (!project)
            throw new AgentProtocolError(
              "repository_missing",
              "Exact worktree could not be opened."
            );
          await activateReviewWindow();
          assertAgentOpenActive(openSignal);
          const window = mainWindow;
          if (!window || window.isDestroyed())
            throw new AgentProtocolError(
              "app_unavailable",
              "Review window is unavailable."
            );
          const cancel = () => {
            if (!window.isDestroyed())
              window.webContents.send("agent:cancelOpen", request.id);
          };
          openSignal.addEventListener("abort", cancel, { once: true });
          result = {
            projectId: project.id,
            repoPath: prepared.repoPath,
            target: prepared.target
          };
          return {
            projectId: project.id,
            reviewTargetId: prepared.reviewTargetId,
            send: () => {
              assertAgentOpenActive(openSignal);
              const selector = prepared.selector;
              if (prepared.applyTarget) {
                getStorage().updateProjectDefaultDiffTarget(
                  project.id,
                  selector.kind === "branch"
                    ? { mode: "branch", ref: selector.base }
                    : selector.kind === "commit"
                      ? { mode: "commit", ref: selector.commit }
                      : { mode: "working_tree" }
                );
                // Companion clients cache workspaces per project, as for human target changes.
                bumpSelectionGeneration(project.id);
                notifyCompanionWorkspaceChanged(project.id, "diff_target");
              }
              window.webContents.send("projects:opened", {
                projectIds: [project.id],
                focusProjectId: project.id,
                agentOpenRequestId: request.id,
                expectedReviewTargetId: prepared.reviewTargetId
              });
            }
          };
        }
      });
      if (!result) throw new AgentProtocolError("internal_error", "Missing open result.");
      return result;
    }
  }).catch(
    optionalAgentServiceFailure({
      background: agentBackground,
      log: (error) => console.error("Agent service unavailable", error)
    })
  );
  if (quitStarted() && agentControlServer) {
    // Quit began after publishing but before this assignment.
    await agentControlServer.close();
    agentControlServer = undefined;
  }
});
void servicesReady
  .then(async () => {
    if (hasProfileLock && !isQuitting && !agentBackground) {
      await ensureReviewWindow();
      scheduleAutoUpdaterWiring();
    }
  })
  .catch((error: unknown) => {
    console.error("Failed to initialize Difftray", error);
    app.quit();
  });

export { mainWindow };

function configureAppRuntime(): void {
  if (didConfigureAppRuntime) {
    return;
  }

  didConfigureAppRuntime = true;

  const appRuntimeConfig = resolveAppRuntimeConfig({
    envVariant: process.env.DIFFTRAY_APP_VARIANT,
    executablePath: process.execPath,
    isPackaged: app.isPackaged,
    productName: app.getName()
  });

  resolvedAppRuntimeConfig = appRuntimeConfig;

  if (process.platform === "win32") {
    app.setAppUserModelId(appRuntimeConfig.appId);
  }

  hasProfileLock = acquireAgentProfile(
    app,
    userDataPath ??
      path.join(app.getPath("appData"), appRuntimeConfig.userDataDirectoryName),
    agentBackground
  );
  if (!hasProfileLock) return;

  // Explicit isolated-profile hook for the packaged CLI smoke harness.
  const agentSmokeDebugPort = process.env.DIFFTRAY_AGENT_SMOKE_DEBUG_PORT;
  if (
    userDataPath &&
    agentSmokeDebugPort &&
    /^\d+$/.test(agentSmokeDebugPort) &&
    Number(agentSmokeDebugPort) >= 1024 &&
    Number(agentSmokeDebugPort) <= 65535
  ) {
    app.commandLine.appendSwitch("remote-debugging-address", "127.0.0.1");
    app.commandLine.appendSwitch("remote-debugging-port", agentSmokeDebugPort);
  }

  if (process.platform === "darwin" && !app.isPackaged) {
    const dockIcon = appIconImage();

    if (dockIcon) {
      app.dock?.setIcon(dockIcon);
    }
  }

  updateState.subscribe(emitUpdatePhase);
}

function installApplicationMenu(): void {
  if (applicationMenuController || !resolvedAppRuntimeConfig) {
    return;
  }

  applicationMenuController = new ApplicationMenuController({
    appName: resolvedAppRuntimeConfig.name,
    checkForUpdates: checkForUpdatesNow,
    developerToolsEnabled: resolvedAppRuntimeConfig.variant === "dev",
    getUpdatePhase: () => updateState.phase,
    onOpenRepositories: () =>
      sendToBrowserWindow(mainWindow, "repositories:quickOpenRequested"),
    onScanRepositoryFolder: () =>
      sendToBrowserWindow(mainWindow, "repositories:scanFolderRequested"),
    onApplicationCommand: (command) =>
      sendToBrowserWindow(mainWindow, "application:command", command),
    onUpdatePhaseChange: (listener) => updateState.subscribe(listener),
    updatesEnabled: resolvedAppRuntimeConfig.variant === "production"
  });
  applicationMenuController.install();
}

async function bootstrapDevStorageFromProduction(): Promise<void> {
  if (!app.isPackaged || resolvedAppRuntimeConfig?.variant !== "dev" || userDataPath) {
    return;
  }

  const destinationDirectory = path.join(app.getPath("userData"), "data");
  const destinationFilename = path.join(destinationDirectory, "difftray.sqlite");
  const sourceFilename = path.join(
    app.getPath("appData"),
    "Difftray",
    "data",
    "difftray.sqlite"
  );

  mkdirSync(destinationDirectory, { recursive: true });

  try {
    const backupFilename = importProductionStorage
      ? await replaceStorageFromExistingProfile(sourceFilename, destinationFilename)
      : undefined;
    const didBootstrap = importProductionStorage
      ? true
      : await bootstrapStorageFromExistingProfile(sourceFilename, destinationFilename);

    if (didBootstrap) {
      console.info(
        "Initialized Difftray Dev storage from production without companion credentials",
        backupFilename ? { previousDevStorageBackup: backupFilename } : undefined
      );
    }
  } catch (caughtError) {
    console.error(
      "Unable to initialize Difftray Dev storage from production; continuing with an empty Dev profile",
      caughtError
    );
  }
}

function handleTrusted(
  channel: string,
  listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
): void {
  ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
    assertTrustedIpcSender(event);

    return listener(event, ...args);
  });
}

function assertTrustedIpcSender(event: IpcMainInvokeEvent): void {
  const senderUrl = event.senderFrame?.url;

  if (!senderUrl || !isTrustedNavigationTarget(senderUrl)) {
    throw new Error("Rejected IPC message from untrusted renderer.");
  }
}

function isTrustedNavigationTarget(rawUrl: string): boolean {
  return (
    trustedRendererLocation !== undefined &&
    isTrustedRendererUrl(rawUrl, trustedRendererLocation)
  );
}

function appIconImage(): NativeImage | undefined {
  const iconPath = path.join(__dirname, "../../../resources/icon.png");
  const image = nativeImage.createFromPath(iconPath);

  return image.isEmpty() ? undefined : image;
}

function emitUpdatePhase(phase: UpdatePhase): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send("updates:phase", phase);
    }
  }
}

function scheduleAutoUpdaterWiring(): void {
  if (didWireAutoUpdater) {
    return;
  }

  if (resolvedAppRuntimeConfig?.variant !== "production") {
    return;
  }

  didWireAutoUpdater = true;

  setTimeout(() => {
    void startAutoUpdaterChecks();
  }, 3_000);
}

async function checkForUpdatesNow(): Promise<void> {
  if (resolvedAppRuntimeConfig?.variant !== "production") {
    return;
  }

  const scheduler = await ensureAutoUpdaterScheduler();

  if (!scheduler) {
    throw new Error(
      updateState.phase.kind === "error"
        ? updateState.phase.message
        : "Unable to check for updates."
    );
  }

  await scheduler.checkNow();
}

async function startAutoUpdaterChecks(): Promise<void> {
  const scheduler = await ensureAutoUpdaterScheduler();

  scheduler?.start();
}

async function ensureAutoUpdaterScheduler(): Promise<UpdateCheckScheduler | undefined> {
  if (updateCheckScheduler) {
    return updateCheckScheduler;
  }

  updateCheckSchedulerPromise ??= wireAutoUpdater().finally(() => {
    updateCheckSchedulerPromise = undefined;
  });

  return updateCheckSchedulerPromise;
}

async function wireAutoUpdater(): Promise<UpdateCheckScheduler | undefined> {
  const log = (await import("electron-log/main.js")).default;

  log.transports.file.level = "info";
  log.initialize();

  let autoUpdater;

  try {
    autoUpdater = await loadAutoUpdater();
  } catch (caughtError) {
    const error =
      caughtError instanceof Error ? caughtError : new Error(String(caughtError));

    updateState.handleEvent({ kind: "error", message: error.message });
    log.error("autoUpdater failed to load:", caughtError);
    console.error("autoUpdater failed to load:", caughtError);
    return undefined;
  }

  autoUpdater.logger = log;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = false;

  const handleUpdateEvent = (event: UpdateEvent): void => {
    updateState.handleEvent(event);
    log.info("autoUpdater event", event, "phase", updateState.phase);
  };

  autoUpdater.on("checking-for-update", () => handleUpdateEvent({ kind: "checking" }));
  autoUpdater.on("update-available", (info) =>
    handleUpdateEvent({ kind: "available", version: info.version })
  );
  autoUpdater.on("update-not-available", () =>
    handleUpdateEvent({ kind: "not-available" })
  );
  autoUpdater.on("download-progress", (progress) =>
    handleUpdateEvent({ kind: "progress", percent: progress.percent })
  );
  autoUpdater.on("update-downloaded", (info) =>
    handleUpdateEvent({ kind: "downloaded", version: info.version })
  );
  autoUpdater.on("error", (error: Error) =>
    handleUpdateEvent({ kind: "error", message: error.message })
  );

  updateCheckScheduler = new UpdateCheckScheduler({
    checkForUpdates: async () => {
      try {
        log.info("autoUpdater checking for updates");
        await autoUpdater.checkForUpdates();
      } catch (caughtError) {
        const error =
          caughtError instanceof Error ? caughtError : new Error(String(caughtError));
        handleUpdateEvent({ kind: "error", message: error.message });
        log.error("autoUpdater.checkForUpdates failed:", caughtError);
        console.error("autoUpdater.checkForUpdates failed:", caughtError);
      }
    }
  });

  return updateCheckScheduler;
}

function getStorage(): DifftrayStorage {
  if (storage) {
    return storage;
  }

  if (isQuitting) {
    throw new Error("Storage is unavailable while Difftray is quitting.");
  }

  const storageDir = path.join(app.getPath("userData"), "data");
  mkdirSync(storageDir, { recursive: true });
  storage = openStorage(path.join(storageDir, "difftray.sqlite"));

  return storage;
}

function getProjectWatchService(): ProjectWatchService {
  if (projectWatchService) {
    return projectWatchService;
  }

  projectWatchService = new ProjectWatchService({
    createWatcher: createChokidarProjectWatcherFactory(),
    emitProjectChange,
    isProjectOpen: (projectId) =>
      getStorage()
        .listOpenProjects()
        .some((project) => project.id === projectId),
    resolveWatchPaths: async (project) => resolveGitProjectWatchPaths(project.path)
  });

  return projectWatchService;
}

function getCompanionLifecycleController(): CompanionLifecycleController {
  if (companionLifecycleController) {
    return companionLifecycleController;
  }

  companionLifecycleController = new CompanionLifecycleController({
    createServer: () => createCompanionServer(createDesktopCompanionDeps()),
    onDiscoveryStateChanged: emitCompanionStateChanged,
    serverIdentity: companionServerIdentity
  });

  return companionLifecycleController;
}

function getCompanionAuthManager(): CompanionAuthManager {
  if (companionAuthManager) {
    return companionAuthManager;
  }

  companionAuthManager = createCompanionAuthManager({
    onStateChanged: emitCompanionStateChanged,
    storage: getStorage()
  });

  return companionAuthManager;
}

function getCompanionProjectList(): CompanionProjectList {
  if (companionProjectList) {
    return companionProjectList;
  }

  companionProjectList = new CompanionProjectList({
    listProjects: () =>
      listAvailableRecentProjects().map((project) => projectView(project)),
    loadSummary: loadProjectReviewSummaryIfAvailable,
    onSummaryUpdated: (projectId) => {
      broadcastCompanionWorkspaceChanged(projectId, "filesystem");
    }
  });

  return companionProjectList;
}

function companionServerIdentity(): ReturnType<
  typeof getOrCreateCompanionServerIdentity
> {
  return getOrCreateCompanionServerIdentity({
    appVersion: app.getVersion(),
    serverName: companionServerNameForFlavor(
      resolveCompanionServerName(),
      resolvedAppRuntimeConfig?.flavor ?? "production"
    ),
    storage: getStorage()
  });
}

async function syncCompanionLifecycleWithSettings(): Promise<void> {
  try {
    await getCompanionLifecycleController().applySettings(getStorage().getAppSettings());
  } catch (caughtError) {
    console.error("Companion server lifecycle sync failed", caughtError);
  }
}

function companionStateView(): CompanionStateView {
  const settings = getStorage().getAppSettings();
  const lifecycleState =
    companionLifecycleController?.state ??
    ({
      enabled: false,
      status: "stopped"
    } as const);
  const discoveryState = getCompanionLifecycleController().discoveryState;
  const port = lifecycleState.status === "running" ? lifecycleState.port : undefined;
  const addresses = port ? companionAddressViews(port) : [];
  const activeSession =
    port === undefined ? null : getCompanionAuthManager().getActivePairingSession();

  return {
    activePairing:
      activeSession && port ? companionPairingStateView(activeSession, addresses) : null,
    addresses,
    devices: activeCompanionDeviceRecords(getStorage().listCompanionDevices()).map(
      companionDeviceView
    ),
    ...(discoveryState.status === "stopped" ? {} : { discovery: discoveryState }),
    enabled: settings.companionEnabled,
    ...(lifecycleState.status === "error"
      ? { errorMessage: lifecycleState.errorMessage }
      : {}),
    pendingPairRequests: getCompanionAuthManager().listPendingPairRequests(),
    ...(port ? { port } : {}),
    status: lifecycleState.status
  };
}

function companionPairingStateView(
  session: CompanionPairingSessionView,
  existingAddresses?: readonly CompanionAddressView[]
): CompanionPairingStateView {
  const lifecycleState = getCompanionLifecycleController().state;

  if (lifecycleState.status !== "running") {
    throw new Error("Companion server is not running.");
  }

  const identity = companionServerIdentity();
  const addresses = existingAddresses ?? companionAddressViews(lifecycleState.port);

  return {
    code: session.code,
    expiresAt: session.expiresAt,
    qrPayload: {
      addresses: addresses.map((address) => address.address),
      expiresAt: session.expiresAt,
      kind: "difftray-pairing",
      protocolVersion: COMPANION_PROTOCOL_VERSION,
      secret: session.secret,
      serverId: identity.serverId,
      serverName: identity.serverName,
      serverPublicKey: identity.serverPublicKey
    }
  };
}

function companionDeviceView(
  device: ReturnType<DifftrayStorage["listCompanionDevices"]>[number]
): CompanionDeviceView {
  return {
    createdAt: device.createdAt,
    id: device.id,
    ...(device.lastSeenAt ? { lastSeenAt: device.lastSeenAt } : {}),
    name: device.name,
    platform: device.platform,
    publicKey: device.publicKey,
    ...(device.revokedAt ? { revokedAt: device.revokedAt } : {})
  };
}

function companionAddressViews(port: number): readonly CompanionAddressView[] {
  const localAddresses = Object.values(networkInterfaces())
    .flatMap((entries) => entries ?? [])
    .filter((entry) => entry.family === "IPv4" && !entry.internal)
    .map((entry) => companionAddressView(entry.address, port));

  return uniqueCompanionAddresses(localAddresses);
}

function companionAddressView(
  host: string,
  port: number,
  forceTailscale = false
): CompanionAddressView {
  return {
    address: `${host}:${String(port)}`,
    host,
    isTailscale: forceTailscale || isTailscaleIpv4Address(host)
  };
}

function uniqueCompanionAddresses(
  addresses: readonly CompanionAddressView[]
): readonly CompanionAddressView[] {
  const seen = new Set<string>();

  return addresses.filter((address) => {
    if (seen.has(address.address)) {
      return false;
    }

    seen.add(address.address);
    return true;
  });
}

function isTailscaleIpv4Address(address: string): boolean {
  const parts = address.split(".").map((part) => Number(part));

  return (
    parts.length === 4 &&
    parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
    parts[0] === 100 &&
    parts[1] !== undefined &&
    parts[1] >= 64 &&
    parts[1] <= 127
  );
}

function emitCompanionStateChanged(): void {
  try {
    const state = companionStateView();

    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send("companion:stateChanged", state);
      }
    }
  } catch (caughtError) {
    console.error("Companion state emission failed", caughtError);
  }
}

function revokeCompanionDeviceEverywhere(id: string): void {
  getStorage().revokeCompanionDevice(id);
  getCompanionLifecycleController().revokeDevice(id);
  emitCompanionStateChanged();
}

function getCompanionWorkspaceChangeBroadcaster(): CompanionWorkspaceChangeBroadcaster {
  if (companionWorkspaceChangeBroadcaster) {
    return companionWorkspaceChangeBroadcaster;
  }

  companionWorkspaceChangeBroadcaster = new CompanionWorkspaceChangeBroadcaster({
    broadcast: notifyCompanionWorkspaceChanged
  });

  return companionWorkspaceChangeBroadcaster;
}

function emitProjectChange(change: ProjectWatchChangeEvent): void {
  worktreeChangeCountCoordinator?.invalidate(change.projectPath);
  emitRendererProjectChange(change);

  getCompanionWorkspaceChangeBroadcaster().notify(change.projectId, "filesystem");
}

function emitRendererProjectChange(change: ProjectWatchChangeEvent): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send("projects:changed", change);
    }
  }
}

function emitProjectsOpened(projectIds: readonly string[], focusProjectId: string): void {
  const payload = { focusProjectId, projectIds: [...projectIds] };

  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send("projects:opened", payload);
    }
  }
}

function emitWorktreeLabelsChanged(change: WorktreeLabelChange): void {
  const project = getStorage().getProjectByPath(change.worktreePath);
  if (project) invalidateCompanionWorkspace(project.id);

  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send("projects:labelsChanged", {
        worktreeId: change.worktreeId,
        worktreePath: change.worktreePath
      });
    }
  }
}

function emitProjectClosed(projectId: string, reason: ProjectClosedReason): void {
  const event: ProjectClosedEvent = { projectId, reason };
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send("projects:closed", event);
    }
  }
}

function emitWorktreeChangeCount(worktreePath: string, changeCount: number): void {
  const payload = { changeCount, worktreePath };

  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send("projects:worktreeChangeCount", payload);
    }
  }
}

function notifyCompanionWorkspaceChanged(
  projectId: string,
  reason: "comments" | "diff_target" | "filesystem" | "review_state"
): void {
  invalidateCompanionWorkspace(projectId);
  if (reason !== "comments") {
    companionProjectList?.invalidate(projectId);
    projectSummaryCoordinator?.invalidate(projectId);
  }

  broadcastCompanionWorkspaceChanged(projectId, reason);
}

function broadcastCompanionWorkspaceChanged(
  projectId: string,
  reason: "comments" | "diff_target" | "filesystem" | "review_state"
): void {
  companionLifecycleController?.broadcastWorkspaceChanged(projectId, reason);
}

let pendingProjectWatcherSync: readonly WatchedProject[] | undefined;
let isProjectWatcherSyncRunning = false;

function syncProjectWatchersInBackground(
  projects: readonly Pick<StoredProjectRecord, "id" | "path">[]
): void {
  if (!projectWatchersEnabled || isQuitting) {
    return;
  }

  pendingProjectWatcherSync = projects.map(projectWatchTarget);

  if (isProjectWatcherSyncRunning) {
    return;
  }

  isProjectWatcherSyncRunning = true;

  void (async () => {
    try {
      for (;;) {
        const projectsToSync = pendingProjectWatcherSync;

        if (!projectsToSync) {
          break;
        }

        pendingProjectWatcherSync = undefined;

        try {
          await getProjectWatchService().syncProjects(projectsToSync);
        } catch (caughtError) {
          console.error("Project watcher sync failed", caughtError);
        }
      }
    } finally {
      isProjectWatcherSyncRunning = false;

      if (pendingProjectWatcherSync) {
        syncProjectWatchersInBackground(pendingProjectWatcherSync);
      }
    }
  })();
}

function watchActiveProjectInBackground(
  project: Pick<StoredProjectRecord, "id" | "path">
): void {
  syncProjectWatchersInBackground([project]);
}

function projectWatchTarget(
  project: Pick<StoredProjectRecord, "id" | "path">
): WatchedProject {
  return {
    id: project.id,
    path: project.path
  };
}

function listAvailableRecentProjects(): readonly StoredProjectRecord[] {
  const projects = getStorage().listOpenProjects();

  // closeOpenProject closes the tab synchronously, so the list below no
  // longer contains the vanished projects.
  for (const projectId of vanishedProjectIds(projects, existsSync)) {
    void closeOpenProject(projectId, "vanished").catch((caughtError: unknown) => {
      console.error("Failed to close vanished project", caughtError);
    });
  }

  return getStorage().listOpenProjects();
}

async function listAvailableRecentProjectViews(): Promise<readonly RecentProjectView[]> {
  const projects = listAvailableRecentProjects();

  return projectViewsWithLabels(
    projects.map((project) => projectView(project)),
    worktreeLabelProjection()
  );
}

function worktreeLabelProjection(): WorktreeLabelProjectionDependencies {
  const storage = getStorage();

  return {
    getLabel: (worktreeId) => storage.getWorktreeLabel(worktreeId),
    listLabels: (worktreePaths) => storage.listWorktreeLabels(worktreePaths),
    worktreeInfo: getWorktreeInfo
  };
}

async function listAvailableRecentProjectViewsWithSummaries(options: {
  readonly includeCommitSubject: boolean;
  readonly summaryMode: "background" | "complete";
}): Promise<readonly RecentProjectView[]> {
  const projects = listAvailableRecentProjects();
  const coordinator = getProjectSummaryCoordinator();

  if (options.summaryMode === "complete") {
    const summaries = await coordinator.loadAll(projects.map((project) => project.id));

    const views = await projectViewsWithLabels(
      projects.map((project, index) =>
        projectView(project, summaries[index] ?? undefined)
      ),
      worktreeLabelProjection()
    );
    return options.includeCommitSubject ? addSelectedCommitSubjects(views) : views;
  }

  const views = await projectViewsWithLabels(
    getCompanionProjectList().list(),
    worktreeLabelProjection()
  );
  return options.includeCommitSubject ? addSelectedCommitSubjects(views) : views;
}

async function addSelectedCommitSubjects(
  projects: readonly RecentProjectView[]
): Promise<readonly RecentProjectView[]> {
  return Promise.all(
    projects.map(async (project) => {
      if (project.defaultDiffTargetMode !== "commit" || !project.defaultCommitRef) {
        return project;
      }

      const subject = await selectedCommitSubject(project.path, project.defaultCommitRef);
      return subject ? { ...project, defaultCommitSubject: subject } : project;
    })
  );
}

const selectedCommitSubjects = new Map<string, string>();

async function selectedCommitSubject(path: string, ref: string): Promise<string | null> {
  const cacheKey = /^[0-9a-f]{7,64}$/i.test(ref) ? `${path}\0${ref}` : null;
  const cached = cacheKey ? selectedCommitSubjects.get(cacheKey) : undefined;
  if (cached) {
    return cached;
  }

  const subject = await loadCommitSubject(path, ref);
  if (subject && cacheKey) {
    if (selectedCommitSubjects.size >= 100) {
      const oldestKey = selectedCommitSubjects.keys().next().value;
      if (oldestKey !== undefined) {
        selectedCommitSubjects.delete(oldestKey);
      }
    }
    selectedCommitSubjects.set(cacheKey, subject);
  }
  return subject;
}

function getProjectSummaryCoordinator(): ProjectSummaryCoordinator<ProjectReviewSummaryView> {
  projectSummaryCoordinator ??= new ProjectSummaryCoordinator({
    concurrency: 2,
    load: loadProjectReviewSummaryIfAvailable
  });

  return projectSummaryCoordinator;
}
function listBranchRefsForProject(projectId: string): Promise<readonly string[]> {
  const project = assertStoredProject(projectId);

  return listBranchRefs(project.path);
}

function listRecentCommitsForProject(
  projectId: string
): Promise<Awaited<ReturnType<typeof listRecentCommits>>> {
  const project = assertStoredProject(projectId);

  return listRecentCommits(project.path);
}

async function updateProjectDiffTarget(
  projectId: string,
  target: DiffTargetBody,
  reportProgress?: ProjectLoadProgressReporter
): Promise<DesktopReviewWorkspaceView> {
  const project = assertStoredProject(projectId);
  const previousTarget = {
    defaultBaseRef: project.defaultBaseRef,
    defaultCommitRef: project.defaultCommitRef,
    defaultDiffTargetMode: project.defaultDiffTargetMode
  };

  if (target.mode === "branch") {
    const baseRefName = target.ref.trim();

    if (baseRefName.length === 0) {
      throw new Error("Base branch is required.");
    }

    getStorage().updateProjectDefaultDiffTarget(projectId, {
      mode: "branch",
      ref: baseRefName
    });
  } else if (target.mode === "commit") {
    const commitRef = target.ref.trim();

    if (commitRef.length === 0) {
      throw new Error("Commit is required.");
    }

    getStorage().updateProjectDefaultDiffTarget(projectId, {
      mode: "commit",
      ref: commitRef
    });
  } else {
    getStorage().updateProjectDefaultDiffTarget(projectId, { mode: "working_tree" });
  }
  bumpSelectionGeneration(projectId);

  try {
    return await loadProjectWorkspace(projectId, reportProgress);
  } catch (caughtError) {
    getStorage().updateProjectDefaultDiffTarget(
      projectId,
      previousTarget.defaultDiffTargetMode === "branch" && previousTarget.defaultBaseRef
        ? { mode: "branch", ref: previousTarget.defaultBaseRef }
        : previousTarget.defaultDiffTargetMode === "commit" &&
            previousTarget.defaultCommitRef
          ? { mode: "commit", ref: previousTarget.defaultCommitRef }
          : { mode: "working_tree" }
    );
    bumpSelectionGeneration(projectId);
    throw caughtError;
  }
}

export function createDesktopCompanionDeps(): CompanionDeps {
  const storage = getStorage();

  return {
    areProjectSummariesPending: (projectIds) =>
      projectIds.some(
        (projectId) =>
          getProjectSummaryCoordinator().isPending(projectId) ||
          getCompanionProjectList().isPending(projectId)
      ),
    companionAuth: getCompanionAuthManager(),
    companionEnvelope: createCompanionEnvelopeVerifier({ storage }),
    closeProject: (projectId) => closeOpenProject(projectId, "closed"),
    isProjectAvailable: isCompanionProjectAvailable,
    commentsReport: async (projectId) =>
      formatProjectCommentsReport(projectId, await loadProjectWorkspace(projectId)),
    createComment: async (input) => {
      const result = await createProjectReviewComment(input);

      if (result.status === "rejected") {
        throw new Error(result.reason);
      }

      notifyDesktopRenderer(input.projectId);
      notifyCompanionWorkspaceChanged(input.projectId, "comments");

      return result.comment;
    },
    deleteComment: (id) => {
      const comment = storage.getReviewComment(id);
      const deleted = deleteProjectReviewComment(id).status === "deleted";

      if (deleted && comment) {
        notifyDesktopRenderer(comment.projectId);
        notifyCompanionWorkspaceChanged(comment.projectId, "comments");
      }

      return Promise.resolve(deleted);
    },
    createFileComment: async (input) => {
      const result = await createProjectReviewFileComment(input);

      if (result.status === "rejected") {
        throw new StaleReviewTargetError(result.reason);
      }

      notifyReviewFeedbackChanged(input.projectId);

      return result.fileComment;
    },
    updateFileComment: (input) => {
      const storedComment = storage.getReviewFileComment(input.commentId);
      const result = updateProjectReviewFileComment({
        body: input.body,
        id: input.commentId
      });

      if (result.status === "updated" && storedComment) {
        notifyReviewFeedbackChanged(storedComment.projectId);
      }

      return Promise.resolve(result.status === "updated" ? result.fileComment : null);
    },
    deleteFileComment: (id) => {
      const storedComment = storage.getReviewFileComment(id);
      const deleted = deleteProjectReviewFileComment(id).status === "deleted";

      if (deleted && storedComment) {
        notifyReviewFeedbackChanged(storedComment.projectId);
      }

      return Promise.resolve(deleted);
    },
    saveReviewNote: async (input) => {
      const result = await saveProjectReviewNote(input);

      if (result.status === "rejected") {
        throw new StaleReviewTargetError(result.reason);
      }

      notifyReviewFeedbackChanged(input.projectId);

      return result.reviewNote;
    },
    setReviewNoteDismissed: async (input) => {
      const result = await setProjectReviewNoteDismissed(input);

      if (result.status === "rejected") {
        if (result.reason === "note_missing") {
          return null;
        }

        throw new StaleReviewTargetError(result.reason);
      }

      notifyReviewFeedbackChanged(input.projectId);

      return result.reviewNote;
    },
    deleteReviewNote: async (input) => {
      const result = await deleteProjectReviewNote(input);

      if (result.status === "rejected") {
        if (result.reason === "note_missing") {
          return false;
        }

        throw new StaleReviewTargetError(result.reason);
      }

      notifyReviewFeedbackChanged(input.projectId);

      return true;
    },
    listBranchRefs: listBranchRefsForProject,
    listRecentCommits: listRecentCommitsForProject,
    listRecentProjects: listAvailableRecentProjectViewsWithSummaries,
    listServerAddresses: () => {
      const state = getCompanionLifecycleController().state;

      return state.status === "running"
        ? companionReportedAddresses({
            hostname: hostname(),
            interfaces: networkInterfaces(),
            platform: process.platform,
            port: state.port
          })
        : [];
    },
    listRepositoryCatalog: () => Promise.resolve(listCompanionRepositoryCatalog()),
    isRepositoryCatalogScanPending: repositoryCatalogScanPending,
    listProjectWorktreeAvailability: (projectIds) =>
      repositoryWorktreeService().availability(projectIds),
    listProjectWorktrees: (projectId) => repositoryWorktreeService().list(projectId),
    openProjectWorktree: async (projectId, body) => {
      const project = await repositoryWorktreeService().open(projectId, body.worktreeId);
      emitProjectsOpened([project.id], project.id);
      return projectViewWithLabel(projectView(project), worktreeLabelProjection());
    },
    openRepositories: openCompanionRepositories,
    setProjectWorktreeLabel: (projectId, body) =>
      repositoryWorktreeService().setLabel(projectId, body.worktreeId, body.label),
    loadReviewedBaseline: loadProjectReviewedBaseline,
    loadFileDiff: async (projectId, pathName) => {
      const [loaded, workspace] = await Promise.all([
        loadProjectFileDiffForCompanion(projectId, pathName),
        companionWorkspaceCache.refresh(projectId)
      ]);
      // A follow during the two reads can leave them on different commits; read
      // the diff once more so the phone never gets one commit's content under
      // another commit's hash.
      const diff =
        loaded && loaded.reviewTargetId !== workspace.reviewTarget.id
          ? await loadProjectFileDiffForCompanion(projectId, pathName)
          : loaded;

      if (!diff) {
        throw new Error(`File diff is not available: ${pathName}`);
      }
      const workspaceFile = workspace.files.find((file) => file.path === pathName);

      if (!workspaceFile || diff.reviewTargetId !== workspace.reviewTarget.id) {
        throw new Error(`File diff is not in the current workspace: ${pathName}`);
      }

      return companionFileDiffResponse(diff, workspaceFile);
    },
    loadFileImage: (projectId, pathName, side, diffHash, previousPath, status) =>
      loadProjectFileImage(projectId, pathName, side, diffHash, previousPath, status),
    loadWorkspaceView: loadCompanionProjectWorkspace,
    selectionGeneration: (projectId) => selectionGenerations.get(projectId) ?? 0,
    markReviewed: async (input) => {
      const result = await markProjectFileReviewed(input);

      if (result.status === "marked") {
        notifyDesktopRenderer(input.projectId);
        notifyCompanionWorkspaceChanged(input.projectId, "review_state");
      }

      return companionMarkResult(result);
    },
    notifyDesktopRenderer,
    revokeDevice: revokeCompanionDeviceEverywhere,
    serverIdentity: companionServerIdentity,
    storage,
    unmarkReviewed: async (input) => {
      const result = await unmarkProjectFileReviewed(input);

      if (result.status === "unmarked") {
        notifyDesktopRenderer(input.projectId);
        notifyCompanionWorkspaceChanged(input.projectId, "review_state");
      }

      return companionUnmarkResult(result);
    },
    updateComment: (input) => {
      const storedComment = storage.getReviewComment(input.commentId);
      const result = updateProjectReviewComment({
        body: input.body,
        id: input.commentId
      });

      if (result.status === "updated" && storedComment) {
        notifyDesktopRenderer(storedComment.projectId);
        notifyCompanionWorkspaceChanged(storedComment.projectId, "comments");
      }

      return Promise.resolve(result.status === "updated" ? result.comment : null);
    },
    updateDiffTarget: async (projectId, target) => {
      const workspace = await updateProjectDiffTarget(projectId, target);

      notifyDesktopRenderer(projectId);
      notifyCompanionWorkspaceChanged(projectId, "diff_target");

      return workspace;
    }
  };
}

function projectLoadProgressReporter(
  sender: WebContents,
  projectId: string
): ProjectLoadProgressReporter {
  return (progress) => {
    const project = getStorage().getProject(projectId);

    if (!project || sender.isDestroyed()) {
      return;
    }

    const payload: ProjectLoadProgressView = {
      ...progress,
      projectId: project.id,
      projectName: project.name,
      projectPath: project.path
    };

    sender.send("projects:loadProgress", payload);
  };
}

async function openProjectFromDialog(
  sender: WebContents
): Promise<ReviewWorkspaceView | null> {
  const dialogOptions: OpenDialogOptions = {
    buttonLabel: "Open Repositories",
    message: "Select one or more repository folders.",
    properties: ["openDirectory", "multiSelections"],
    title: "Select one or more repository folders"
  };
  const dialogResult = mainWindow
    ? await dialog.showOpenDialog(mainWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions);

  if (dialogResult.canceled) {
    return null;
  }

  if (dialogResult.filePaths.length === 0) {
    return null;
  }

  const openResult = await openRepositoryPaths(dialogResult.filePaths);
  if (dialogResult.filePaths.length > 1) void showRepositoryOpenSummary(openResult);
  const project = openResult.projects[0];

  if (!project) {
    throw new Error("Selected folder is not inside a Git repository.");
  }

  const workspace = await loadProjectWorkspace(
    project.id,
    projectLoadProgressReporter(sender, project.id)
  );

  notifyCompanionWorkspaceChanged(project.id, "filesystem");

  return workspace;
}

function openRepositoryPaths(
  selectedPaths: readonly string[]
): Promise<RepositoryOpenBatchResult> {
  return createRepositoryOpenService({
    findRepository: findGitRepository,
    isLinkedWorktree: async (repositoryPath) =>
      (await getWorktreeInfo(repositoryPath)).isLinkedWorktree,
    isProjectOpen: (projectId) => getStorage().getProjectTabOrder().includes(projectId),
    now: () => new Date(),
    clearProjectWorktreeIdentity: (projectId) =>
      getStorage().clearProjectWorktreeIdentity(projectId),
    registerProject: upsertOpenedProject,
    refreshProjectRepository: refreshStoredProjectRepository
  }).openPaths(selectedPaths);
}

function refreshStoredProjectRepository(project: {
  readonly id: string;
  readonly path: string;
}): Promise<void> {
  return refreshProjectRepository({ storage: getStorage() }, project);
}

async function previewDroppedRepositoryPaths(droppedPaths: readonly string[]): Promise<
  readonly {
    readonly displayPath: string;
    readonly id: string;
    readonly name: string;
    readonly rememberEligible: boolean;
  }[]
> {
  droppedRepositoryCandidates.clear();
  const candidates = await previewDroppedRepositoryCandidates(droppedPaths, {
    discoverRepositories,
    findRepository: findGitRepository,
    isDirectory: (pathName) => statSync(pathName).isDirectory(),
    realpath: (pathName) => realpathSync.native(pathName)
  });
  return candidates.map((candidate) => {
    const id = randomUUID();
    droppedRepositoryCandidates.set(id, candidate);
    return {
      displayPath: candidate.path,
      id,
      name: path.basename(candidate.path),
      rememberEligible: Boolean(candidate.searchRootPath)
    };
  });
}

async function showRepositoryOpenSummary(
  result: RepositoryOpenBatchResult
): Promise<void> {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  await dialog.showMessageBox(mainWindow, {
    buttons: ["Done"],
    detail: `${String(result.newlyOpenedCount)} opened · ${String(result.duplicates.length)} already open or duplicated · ${String(result.failures.length)} failed validation`,
    message: `Opened ${String(result.newlyOpenedCount)} ${result.newlyOpenedCount === 1 ? "repository" : "repositories"}`,
    title: "Repository open complete",
    type: result.failures.length > 0 ? "warning" : "info"
  });
}

async function offerDroppedFoldersAsSearchRoots(
  failedPaths: readonly string[]
): Promise<void> {
  const folders = failedPaths.filter((pathName) => {
    try {
      return statSync(pathName).isDirectory();
    } catch {
      return false;
    }
  });
  if (folders.length === 0) return;
  const response = mainWindow
    ? await dialog.showMessageBox(mainWindow, {
        buttons: ["Scan for repositories", "Not now"],
        cancelId: 1,
        defaultId: 0,
        detail: folders.join("\n"),
        message:
          folders.length === 1
            ? "This folder is not a Git repository. Scan inside it instead?"
            : "Some folders are not Git repositories. Scan inside them instead?",
        title: "Remember as repository search folder?",
        type: "question"
      })
    : { response: 1 };
  if (response.response !== 0) return;
  for (const folder of folders) {
    const root = getStorage().addRepositorySearchRoot(folder);
    void scanRepositoryRoot(root.id).catch(() => undefined);
  }
}

function listCompanionRepositoryCatalog(): readonly RepositoryCatalogEntry[] {
  return listCompanionRepositoryCatalogView({
    listOpenProjects: () => getStorage().listOpenProjects(),
    listRepositoryCatalog: () => getStorage().listRepositoryCatalog(),
    scheduleStaleScans: () => {
      setImmediate(queueStaleRepositoryScans);
    }
  });
}

function repositoryCatalogScanPending(): boolean {
  if (repositoryScans.size > 0) return true;

  const staleBefore = Date.now() - 24 * 60 * 60 * 1000;
  return getStorage()
    .listRepositorySearchRoots()
    .some((root) => shouldRefreshRepositorySearchRoot(root, staleBefore));
}

async function openCompanionRepositories(
  body: OpenRepositoriesBody
): Promise<OpenRepositoriesResponse> {
  const failures: OpenRepositoriesResponse["failures"][number][] = [];
  const paths: string[] = [];

  for (const repositoryId of body.repositoryIds) {
    const entry = getStorage().getRepositoryCatalogEntry(repositoryId);
    if (!entry) {
      failures.push({ reason: "invalid", repositoryId });
      continue;
    }
    if (!entry.available || !existsSync(entry.path)) {
      failures.push({ reason: "missing", repositoryId });
      continue;
    }
    const root = getStorage()
      .listRepositorySearchRoots()
      .find((candidate) => candidate.id === entry.rootId && candidate.enabled);
    if (!root || !isCatalogPathAuthorized(root.path, entry.path)) {
      failures.push({ reason: "unauthorized", repositoryId });
      continue;
    }
    const validatedPath = await validatedAuthorizedCatalogRepositoryPath(
      root.path,
      entry.path
    );
    if (!validatedPath) {
      failures.push({ reason: "missing", repositoryId });
      continue;
    }
    paths.push(validatedPath);
  }

  const result = await openRepositoryPaths(paths);
  const focusProject = result.projects[0];
  if (focusProject) {
    emitProjectsOpened(
      result.projects.map((project) => project.id),
      focusProject.id
    );
  }
  const openedPaths = new Set(result.projects.map((project) => project.path));
  for (const pathName of paths) {
    if (!openedPaths.has(pathName)) {
      const entry = getStorage()
        .listRepositoryCatalog()
        .find((candidate) => candidate.path === pathName);
      if (entry) failures.push({ reason: "missing", repositoryId: entry.id });
    }
  }

  return {
    failures,
    openedProjects: await projectViewsWithLabels(
      result.projects.map((project) => projectView(project)),
      worktreeLabelProjection()
    )
  };
}

function repositoryWorktreeService() {
  const changeCounts = getWorktreeChangeCountCoordinator();

  return createRepositoryWorktreeService({
    changeCount: (worktreePath) => changeCounts.get(worktreePath),
    findProject: (projectId) => getStorage().getProject(projectId),
    findRepository: findGitRepository,
    labelService: worktreeLabelService(),
    listLabels: (worktreePaths) => getStorage().listWorktreeLabels(worktreePaths),
    listOpenProjects: () => getStorage().listOpenProjects(),
    listWorktrees: listGitWorktrees,
    openPaths: openRepositoryPaths,
    persistProject: (project) => getStorage().upsertProject(project),
    pathExists: existsSync,
    queueChangeCount: (worktreePath, options) =>
      changeCounts.queue(worktreePath, options),
    worktreeInfo: getWorktreeInfo
  });
}

function worktreeLabelService() {
  return createWorktreeLabelService({
    canonicalPath: (requestedPath) => Promise.resolve(realpathSync.native(requestedPath)),
    findRepository: findGitRepository,
    listWorktrees: listGitWorktrees,
    onChanged: emitWorktreeLabelsChanged,
    pathExists: existsSync,
    resetLabel: (worktreeId) => getStorage().resetWorktreeLabel(worktreeId),
    setLabel: (input) => getStorage().setWorktreeLabel(input),
    worktreeInfo: getWorktreeInfo
  });
}

function repositorySearchRootSuggestions(): readonly {
  readonly id: string;
  readonly name: string;
  readonly path: string;
}[] {
  const configuredRoots = getStorage()
    .listRepositorySearchRoots()
    .filter((root) => root.enabled)
    .map((root) => path.normalize(root.path));
  const candidates = [
    ...getStorage()
      .listKnownProjects()
      .map((project) => path.dirname(project.path)),
    ...["Workspace", "Developer", "Projects", "src"].map((name) =>
      path.join(homedir(), name)
    )
  ];
  const seen = new Set<string>();

  return candidates.flatMap((candidate) => {
    let resolved: string;
    try {
      if (!statSync(candidate).isDirectory()) return [];
      resolved = path.normalize(realpathSync(candidate));
    } catch {
      return [];
    }
    if (
      !isSafeRepositorySearchRootSuggestion(resolved) ||
      seen.has(resolved) ||
      configuredRoots.some(
        (root) => root === resolved || isPathInsideApprovedRoot(root, resolved)
      )
    ) {
      return [];
    }
    seen.add(resolved);
    return [
      {
        id: createHash("sha256").update(resolved).digest("base64url"),
        name: path.basename(resolved),
        path: resolved
      }
    ];
  });
}

function getWorktreeChangeCountCoordinator(): ProjectSummaryCoordinator<number> {
  worktreeChangeCountCoordinator ??= new ProjectSummaryCoordinator({
    concurrency: 2,
    load: async (worktreePath) => (await getGitStatus(worktreePath)).length,
    onLoaded: (worktreePath, changeCount) => {
      if (changeCount !== null) {
        emitWorktreeChangeCount(worktreePath, changeCount);
      }
    }
  });

  return worktreeChangeCountCoordinator;
}

function scanRepositoryRoot(rootId: string): Promise<void> {
  if (isQuitting) {
    return Promise.reject(new Error("Cannot scan repositories while quitting."));
  }
  const existing = repositoryScans.get(rootId);
  if (existing) return existing.promise;
  const root = getStorage()
    .listRepositorySearchRoots()
    .find((candidate) => candidate.id === rootId && candidate.enabled);
  if (!root) return Promise.reject(new Error("Repository search root not found."));

  getStorage().beginRepositoryRootScan(rootId);
  const controller = new AbortController();
  const scan = discoverRepositories({
    findRepository: findGitRepository,
    onProgress: (progress) => {
      emitRepositoryScanProgress({ ...progress, rootId, status: "scanning" });
    },
    rootPath: root.path,
    signal: controller.signal
  })
    .then((result) => {
      if (isQuitting || !storage) return;
      storage.replaceRepositoryCatalogForRoot(rootId, result.candidates);
      emitRepositoryScanProgress({
        rootId,
        scannedDirectories: result.scannedDirectories,
        skippedDirectories: result.skippedDirectories,
        status: "complete"
      });
    })
    .catch((error: unknown) => {
      if (isRepositoryScanAbort(error) || isQuitting) {
        if (isQuitting) return;
        emitRepositoryScanProgress({
          rootId,
          scannedDirectories: 0,
          skippedDirectories: 0,
          status: "cancelled"
        });
        return;
      }
      if (!storage) return;
      storage.failRepositoryRootScan(
        rootId,
        error instanceof Error ? error.message : "Repository scan failed"
      );
      emitRepositoryScanProgress({
        rootId,
        scannedDirectories: 0,
        skippedDirectories: 0,
        status: "failed"
      });
      throw error;
    })
    .finally(() => {
      repositoryScans.delete(rootId);
    });
  repositoryScans.set(rootId, { controller, promise: scan });
  return scan;
}

function emitRepositoryScanProgress(progress: {
  readonly rootId: string;
  readonly scannedDirectories: number;
  readonly skippedDirectories: number;
  readonly status: "cancelled" | "complete" | "failed" | "scanning";
}): void {
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) {
      window.webContents.send("repositories:scanProgress", progress);
    }
  }
}

function queueStaleRepositoryScans(): void {
  if (isQuitting || !storage) return;
  const activeStorage = storage;
  const staleBefore = Date.now() - 24 * 60 * 60 * 1000;
  for (const root of activeStorage.listRepositorySearchRoots()) {
    if (shouldRefreshRepositorySearchRoot(root, staleBefore)) {
      void scanRepositoryRoot(root.id).catch(() => undefined);
    }
  }
}

function isCatalogPathAuthorized(rootPath: string, candidatePath: string): boolean {
  try {
    return isPathInsideApprovedRoot(
      realpathSync.native(rootPath),
      realpathSync.native(candidatePath)
    );
  } catch {
    return false;
  }
}

async function validatedCatalogRepositoryPath(
  catalogPath: string
): Promise<string | null> {
  try {
    const repository = await findGitRepository(catalogPath);
    if (!repository) return null;
    return realpathSync.native(repository.root) === realpathSync.native(catalogPath)
      ? repository.root
      : null;
  } catch {
    return null;
  }
}

async function validatedAuthorizedCatalogRepositoryPath(
  rootPath: string,
  catalogPath: string
): Promise<string | null> {
  const validatedPath = await validatedCatalogRepositoryPath(catalogPath);
  if (!validatedPath || !isCatalogPathAuthorized(rootPath, validatedPath)) {
    return null;
  }
  return validatedPath;
}

async function loadProjectWorkspace(
  projectId: string,
  reportProgress?: ProjectLoadProgressReporter
): Promise<DesktopReviewWorkspaceView> {
  const storedProject = getStorage().getProject(projectId);

  if (!storedProject) {
    throw new Error(`Project is not stored: ${projectId}`);
  }

  // Verify a stored label alongside the review load rather than after it, so a
  // labeled project adds no serial Git latency to workspace loads.
  const labeledProject = projectViewWithLabel(
    projectView(storedProject),
    worktreeLabelProjection()
  ).catch(() => undefined);
  // The view uses the project the load returns, which holds a followed commit.
  const { files, progress, project, reviewTarget, reviewTargetId } =
    await loadProjectReviewState(storedProject, reportProgress);
  const followed = followedCommitFor(project.id, reviewTarget);

  watchActiveProjectInBackground(project);
  reportProgress?.({
    message: "Preparing diff view",
    phase: "preparing_workspace"
  });

  const noteSnapshot = getStorage().getReviewNoteSnapshot(
    createReviewNoteScopeId(reviewTarget)
  );
  const workspace = reviewWorkspaceView({
    comments: getStorage().listReviewComments(reviewTargetId),
    fileComments: getStorage().listReviewFileComments(reviewTargetId),
    files,
    ...(followed ? { followed } : {}),
    progress,
    project,
    reviewNote: noteSnapshot.note,
    reviewNoteVersion: noteSnapshot.token,
    reviewTarget,
    reviewTargetId
  });

  const customLabel = (await labeledProject)?.customLabel;
  return customLabel === undefined
    ? workspace
    : { ...workspace, project: { ...workspace.project, customLabel } };
}

async function loadProjectReviewSummaryIfAvailable(
  projectId: string
): Promise<ProjectReviewSummaryView | null> {
  const project = getStorage().getProject(projectId);

  if (!project) {
    return null;
  }

  return loadUnlessVanished({
    isPresent: () => isProjectPathPresent(project.path, existsSync),
    load: async () => {
      const { files, progress } = await loadProjectReviewState(project);
      return projectReviewSummaryView(files, progress);
    },
    onVanished: async () => {
      await closeOpenProject(project.id, "vanished");
    }
  });
}

async function isCompanionProjectAvailable(projectId: string): Promise<boolean> {
  const project = getStorage().getProject(projectId);
  if (!project) return false;
  if (isProjectPathPresent(project.path, existsSync)) return true;
  await closeOpenProject(project.id, "vanished");
  return false;
}

async function loadCompanionProjectWorkspace(
  projectId: string
): Promise<ReviewWorkspaceView> {
  return companionWorkspaceCache.load(projectId);
}

async function loadProjectReviewState(
  storedProject: StoredProjectRecord,
  reportProgress?: ProjectLoadProgressReporter
): Promise<{
  readonly files: readonly FileReviewStateWithSummary[];
  readonly progress: ReviewProgress;
  readonly project: StoredProjectRecord;
  readonly reviewTarget: ReviewTarget;
  readonly reviewTargetId: string;
}> {
  let project = storedProject;
  let followed: FollowedCommit | undefined;
  try {
    const result = await followRewrittenSelection(getStorage(), storedProject, {
      isFollowHeld: () => agentOpenCoordinator.isOpening()
    });
    project = result.project;
    followed = result.followed;
  } catch (error) {
    console.warn("Could not follow the rewritten selected commit", error);
  }
  // Sent for the renderer's own loads too: a renderer that already shows the
  // destination ignores it, and one whose response is discarded still reloads.
  if (followed) notifySelectionFollowed(project.id, followed);
  const state = await loadExplicitReviewState(
    getStorage(),
    project,
    selectedReviewSelector(project),
    getStorage().getAppSettings().showGeneratedFiles,
    (progress) => reportProgress?.(projectProgressFromGit(progress))
  );
  reportProgress?.({
    message: "Resolving review state",
    phase: "resolving_review_state"
  });
  return { ...state, project };
}

async function loadProjectWorkspaceIfAvailable(
  projectId: string,
  reportProgress?: ProjectLoadProgressReporter
): Promise<DesktopReviewWorkspaceView | null> {
  const project = getStorage().getProject(projectId);

  if (!project) {
    return null;
  }

  return loadUnlessVanished({
    isPresent: () => isProjectPathPresent(project.path, existsSync),
    load: () => loadProjectWorkspace(projectId, reportProgress),
    onVanished: async () => {
      await closeOpenProject(project.id, "vanished");
    }
  });
}

// Mark and unmark for one project run in call order. Without this a slow
// unmark can finish after a later mark and delete it.
const reviewMarkQueue = new KeyedSerialQueue();

function markProjectFileReviewed(
  input: CompanionMarkReviewedBody & { readonly projectId: string }
): Promise<MarkReviewedResult> {
  return reviewMarkQueue.run(input.projectId, () => markProjectFileReviewedNow(input));
}

function unmarkProjectFileReviewed(
  input: CompanionMarkReviewedBody & { readonly projectId: string }
): Promise<UnmarkReviewedResult> {
  return reviewMarkQueue.run(input.projectId, () => unmarkProjectFileReviewedNow(input));
}

async function markProjectFileReviewedNow(
  input: CompanionMarkReviewedBody & { readonly projectId: string }
): Promise<MarkReviewedResult> {
  const totalStartedAt = performance.now();
  const { displayedDiffHash, path: pathName, projectId, reviewTargetId } = input;
  const project = assertStoredProject(projectId);
  const storedReviewTarget = getStorage().getReviewTarget(reviewTargetId);
  const reviewTarget =
    storedReviewTarget?.projectId === projectId
      ? reviewTargetFromRecord(storedReviewTarget)
      : undefined;
  const fileLoadStartedAt = performance.now();
  const file =
    reviewTarget !== undefined
      ? await loadCurrentReviewFile(project, reviewTarget, pathName)
      : null;
  const fileLoadMs = elapsedSince(fileLoadStartedAt);

  if (!file || !reviewTarget) {
    const workspace = await loadProjectWorkspace(projectId);
    logMainPerformance("reviews.markFileReviewed", {
      fileLoadMs,
      reason: "file_missing",
      status: "rejected",
      totalMs: elapsedSince(totalStartedAt)
    });
    return {
      reason: "file_missing",
      status: "rejected",
      workspace
    };
  }

  if (file.diffHash !== displayedDiffHash) {
    const workspace = await loadProjectWorkspace(projectId);
    logMainPerformance("reviews.markFileReviewed", {
      fileLoadMs,
      reason: "stale_diff",
      status: "rejected",
      totalMs: elapsedSince(totalStartedAt)
    });
    return {
      reason: "stale_diff",
      status: "rejected",
      workspace
    };
  }

  const baselineStartedAt = performance.now();
  const baseline = file.baselineEligible
    ? await captureReviewBaseline({
        currentDiffHash: currentReviewFileDiffHash(
          project,
          reviewTarget,
          pathName,
          file.previousPath
        ),
        expectedDiffHash: file.diffHash,
        git: { readBlobIdAtRef, readNewSideTextSnapshot },
        path: pathName,
        ...(file.previousPath ? { previousPath: file.previousPath } : {}),
        repoPath: project.path,
        reviewTarget,
        status: file.status
      })
    : undefined;
  const baselineMs = elapsedSince(baselineStartedAt);
  const result = getStorage().verifyAndMarkReviewed({
    ...file.lineageFields,
    ...(baseline ? { baseline } : {}),
    currentDiffHash: file.diffHash,
    displayedDiffHash,
    path: pathName,
    ...(file.previousPath ? { previousPath: file.previousPath } : {}),
    projectId,
    reviewTargetId
  });

  if (!result.marked) {
    const workspace = await loadProjectWorkspace(projectId);
    logMainPerformance("reviews.markFileReviewed", {
      fileLoadMs,
      reason: result.reason,
      status: "rejected",
      totalMs: elapsedSince(totalStartedAt)
    });
    return {
      reason: result.reason,
      status: "rejected",
      workspace
    };
  }

  const workspaceLoadStartedAt = performance.now();
  const workspace = await loadProjectWorkspace(projectId);
  const workspaceLoadMs = elapsedSince(workspaceLoadStartedAt);
  logMainPerformance("reviews.markFileReviewed", {
    baselineMs,
    fileLoadMs,
    fileCount: workspace.files.length,
    path: pathName,
    status: "marked",
    totalMs: elapsedSince(totalStartedAt),
    workspaceLoadMs
  });

  return {
    status: "marked",
    workspace
  };
}

async function unmarkProjectFileReviewedNow(
  input: CompanionMarkReviewedBody & { readonly projectId: string }
): Promise<UnmarkReviewedResult> {
  const { displayedDiffHash, path: pathName, projectId, reviewTargetId } = input;
  const workspace = await loadProjectWorkspace(projectId);
  const file = workspace.files.find((candidate) => candidate.path === pathName);

  if (!file) {
    return {
      reason: "file_missing",
      status: "rejected",
      workspace
    };
  }

  if (
    workspace.reviewTarget.id !== reviewTargetId ||
    file.diffHash !== displayedDiffHash
  ) {
    return {
      reason: "stale_diff",
      status: "rejected",
      workspace
    };
  }

  const project = assertStoredProject(projectId);
  const reviewTarget = await loadCurrentProjectReviewTarget(project);
  const current = await loadCurrentReviewFile(
    project,
    reviewTarget,
    pathName,
    file.previousPath
  );

  if (
    createReviewTargetId(reviewTarget) !== reviewTargetId ||
    current?.diffHash !== displayedDiffHash
  ) {
    return {
      reason: "stale_diff",
      status: "rejected",
      workspace
    };
  }

  const result = getStorage().verifyAndUnmarkReviewed({
    ...current.lineageFields,
    currentDiffHash: file.diffHash,
    displayedDiffHash,
    path: file.path,
    reviewTargetId
  });

  if (!result.unmarked) {
    return {
      reason: result.reason,
      status: "rejected",
      workspace
    };
  }

  return {
    status: "unmarked",
    workspace: workspaceWithUpdatedReviewState(workspace, file.path, {
      invalidated: invalidatedAfterUnmark(
        getStorage(),
        reviewTarget,
        reviewTargetId,
        file.path,
        file.diffHash
      ),
      reviewed: false
    })
  };
}

async function createProjectReviewComment(
  input: CompanionCreateCommentBody & { readonly projectId: string }
): Promise<CreateReviewCommentResult> {
  const {
    body: rawBody,
    diffHash,
    lineEnd,
    lineStart,
    path: pathName,
    projectId,
    reviewTargetId,
    side
  } = input;
  const body = rawBody.trim();
  const project = assertStoredProject(projectId);
  const reviewTarget = await loadCurrentProjectReviewTarget(project);
  const currentReviewTargetId = createReviewTargetId(reviewTarget);

  if (currentReviewTargetId !== reviewTargetId) {
    return {
      reason: "stale_diff",
      status: "rejected"
    };
  }

  const file = await loadCurrentReviewFile(
    project,
    reviewTarget,
    pathName,
    input.previousPath
  );

  if (!file) {
    return {
      reason: "file_missing",
      status: "rejected"
    };
  }

  if (file.diffHash !== diffHash) {
    return {
      reason: "stale_diff",
      status: "rejected"
    };
  }

  if (body.length === 0) {
    throw new Error("Review comment body is required.");
  }

  const excerptJson = await captureCommentExcerpt(
    () => loadExplicitFileDiff(project.path, reviewTarget, pathName, input.previousPath),
    { diffHash: file.diffHash, lineEnd, lineStart, side },
    currentReviewFileDiffHash(project, reviewTarget, pathName, input.previousPath)
  );
  const comment = getStorage().createReviewComment({
    body,
    diffHash: file.diffHash,
    excerptJson,
    lineEnd,
    lineStart,
    path: pathName,
    ...(file.previousPath ? { previousPath: file.previousPath } : {}),
    projectId,
    reviewTargetId,
    side
  });

  return {
    comment: reviewCommentView(comment),
    status: "created"
  };
}

function updateProjectReviewComment(
  input: CompanionUpdateCommentBody & { readonly id: string }
): UpdateReviewCommentResult {
  const body = input.body.trim();

  if (body.length === 0) {
    throw new Error("Review comment body is required.");
  }

  const comment = getStorage().updateReviewComment(input.id, body);

  if (!comment) {
    return {
      reason: "comment_missing",
      status: "rejected"
    };
  }

  return {
    comment: reviewCommentView(comment),
    status: "updated"
  };
}

function deleteProjectReviewComment(commentId: string): DeleteReviewCommentResult {
  if (!getStorage().deleteReviewComment(commentId)) {
    return {
      reason: "comment_missing",
      status: "rejected"
    };
  }

  return { status: "deleted" };
}

async function createProjectReviewFileComment(
  input: CompanionCreateFileCommentBody & { readonly projectId: string }
): Promise<CreateReviewFileCommentResult> {
  const { diffHash, path: pathName, projectId, reviewTargetId } = input;
  const body = input.body.trim();
  const project = assertStoredProject(projectId);
  const reviewTarget = await loadCurrentProjectReviewTarget(project);

  if (createReviewTargetId(reviewTarget) !== reviewTargetId) {
    return {
      reason: "stale_diff",
      status: "rejected"
    };
  }

  const file = await loadCurrentReviewFile(
    project,
    reviewTarget,
    pathName,
    input.previousPath
  );

  if (!file) {
    return {
      reason: "file_missing",
      status: "rejected"
    };
  }

  if (file.diffHash !== diffHash) {
    return {
      reason: "stale_diff",
      status: "rejected"
    };
  }

  if (body.length === 0) {
    throw new Error("Review comment body is required.");
  }

  const excerptJson = await captureFileCommentExcerpt(
    () => loadExplicitFileDiff(project.path, reviewTarget, pathName, input.previousPath),
    file.diffHash,
    currentReviewFileDiffHash(project, reviewTarget, pathName, input.previousPath)
  );
  const fileComment = getStorage().createReviewFileComment({
    body,
    diffHash: file.diffHash,
    excerptJson,
    path: pathName,
    ...(file.previousPath ? { previousPath: file.previousPath } : {}),
    projectId,
    reviewTargetId
  });

  return {
    fileComment: reviewFileCommentView(fileComment),
    status: "created"
  };
}

function updateProjectReviewFileComment(
  input: CompanionUpdateCommentBody & { readonly id: string }
): UpdateReviewFileCommentResult {
  const fileComment = getStorage().updateReviewFileComment(
    input.id,
    trimmedNoteBody(input.body)
  );

  if (!fileComment) {
    return {
      reason: "comment_missing",
      status: "rejected"
    };
  }

  return {
    fileComment: reviewFileCommentView(fileComment),
    status: "updated"
  };
}

function deleteProjectReviewFileComment(
  commentId: string
): DeleteReviewFileCommentResult {
  if (!getStorage().deleteReviewFileComment(commentId)) {
    return {
      reason: "comment_missing",
      status: "rejected"
    };
  }

  return { status: "deleted" };
}

type ReviewNoteTargetInput = {
  readonly projectId: string;
  readonly reviewTargetId: string;
};

async function currentReviewNoteScopeId(
  input: ReviewNoteTargetInput
): Promise<string | null> {
  const project = assertStoredProject(input.projectId);
  const reviewTarget = await loadCurrentProjectReviewTarget(project);

  return createReviewTargetId(reviewTarget) === input.reviewTargetId
    ? createReviewNoteScopeId(reviewTarget)
    : null;
}

async function saveProjectReviewNote(
  input: ReviewNoteTargetInput & { readonly body: string }
): Promise<SaveReviewNoteResult> {
  const body = trimmedNoteBody(input.body);
  const scopeId = await currentReviewNoteScopeId(input);

  if (!scopeId) {
    return {
      reason: "stale_diff",
      status: "rejected"
    };
  }

  const project = assertStoredProject(input.projectId);
  const excerptJson = await captureNoteExcerpt(
    async () => {
      const summaries = await loadTargetSummaries(
        project.path,
        selectedReviewSelector(project)
      );
      if (createReviewTargetId(summaries.reviewTarget) !== input.reviewTargetId)
        throw new Error("Review target changed while loading the note excerpt.");
      return summaries.files.map((file) => ({
        additions: file.additions,
        deletions: file.deletions,
        path: file.newPath
      }));
    },
    scopeId,
    () => currentReviewNoteScopeId(input)
  );
  const reviewNote = getStorage().saveReviewNote({
    body,
    excerptJson,
    projectId: input.projectId,
    scopeId
  });

  return {
    reviewNote: reviewNoteView(
      reviewNote,
      getStorage().getReviewNoteSnapshot(scopeId).token
    ),
    status: "saved"
  };
}

async function setProjectReviewNoteDismissed(
  input: ReviewNoteTargetInput & { readonly dismissed: boolean }
): Promise<SetReviewNoteDismissedResult> {
  const scopeId = await currentReviewNoteScopeId(input);

  if (!scopeId) {
    return {
      reason: "stale_diff",
      status: "rejected"
    };
  }

  const reviewNote = getStorage().setReviewNoteDismissed(scopeId, input.dismissed);

  if (!reviewNote) {
    return {
      reason: "note_missing",
      status: "rejected"
    };
  }

  return {
    reviewNote: reviewNoteView(
      reviewNote,
      getStorage().getReviewNoteSnapshot(scopeId).token
    ),
    status: "updated"
  };
}

async function deleteProjectReviewNote(
  input: ReviewNoteTargetInput
): Promise<DeleteReviewNoteResult> {
  const scopeId = await currentReviewNoteScopeId(input);

  if (!scopeId) {
    return {
      reason: "stale_diff",
      status: "rejected"
    };
  }

  if (!getStorage().deleteReviewNote(scopeId)) {
    return {
      reason: "note_missing",
      status: "rejected"
    };
  }

  return { status: "deleted" };
}

function activeReviewNoteView(workspace: ReviewWorkspaceView): ReviewNoteView | null {
  const reviewNote = workspace.reviewNote ?? null;

  return reviewNote && !reviewNote.dismissedAt ? reviewNote : null;
}

async function formatProjectCommentsReport(
  projectId: string,
  workspace: ReviewWorkspaceView
): Promise<string> {
  const record = getStorage().getReviewTarget(workspace.reviewTarget.id);
  const target = record ? reviewTargetFromRecord(record) : undefined;
  if (target?.projectId !== projectId) throw new Error("Review target is unavailable.");
  return formatExplicitReviewReport(
    assertStoredProject(projectId).path,
    target,
    workspace
  );
}

function companionMarkResult(result: MarkReviewedResult): CompanionMarkResult {
  return result.status === "marked"
    ? {
        marked: true,
        workspaceSummary: workspaceSummaryFromWorkspace(result.workspace)
      }
    : {
        stale: true,
        workspace: result.workspace
      };
}

function companionUnmarkResult(result: UnmarkReviewedResult): CompanionUnmarkResult {
  return result.status === "unmarked"
    ? {
        unmarked: true,
        workspaceSummary: workspaceSummaryFromWorkspace(result.workspace)
      }
    : {
        stale: true,
        workspace: result.workspace
      };
}

function workspaceSummaryFromWorkspace(workspace: ReviewWorkspaceView): WorkspaceSummary {
  return {
    files: workspace.files.map((file) => ({
      invalidated: file.invalidated,
      path: file.path,
      reviewed: file.reviewed
    })),
    progress: workspace.progress
  };
}

function notifyReviewFeedbackChanged(projectId: string): void {
  notifyDesktopRenderer(projectId);
  notifyCompanionWorkspaceChanged(projectId, "comments");
}

// Per project, bumped by every selection change and follow, so a companion
// workspace read that started under an older selection is read again.
const selectionGenerations = new Map<string, number>();

function bumpSelectionGeneration(projectId: string): void {
  selectionGenerations.set(projectId, (selectionGenerations.get(projectId) ?? 0) + 1);
}

/** Tells the renderer and the phone that the selected commit followed its rewrite. */
function notifySelectionFollowed(projectId: string, followed: FollowedCommit): void {
  bumpSelectionGeneration(projectId);
  getProjectSummaryCoordinator().invalidate(projectId);
  const project = getStorage().getProject(projectId);

  if (project) {
    emitRendererProjectChange({
      followed,
      projectId,
      projectPath: project.path,
      reasons: ["selection_followed"],
      sequence: Date.now()
    });
  }
  notifyCompanionWorkspaceChanged(projectId, "diff_target");
}

function notifyDesktopRenderer(projectId: string): void {
  getProjectSummaryCoordinator().invalidate(projectId);
  const project = getStorage().getProject(projectId);

  if (!project) {
    return;
  }

  emitRendererProjectChange({
    projectId,
    projectPath: project.path,
    reasons: ["worktree"],
    sequence: Date.now()
  });
}

async function openFileInEditor(
  projectId: string,
  pathName: string
): Promise<OpenFileInEditorResult> {
  const project = getStorage().getProject(projectId);

  if (!project) {
    throw new Error(`Project is not stored: ${projectId}`);
  }

  const workspace = await loadProjectWorkspace(projectId);
  const file = workspace.files.find((candidate) => candidate.path === pathName);

  if (!file || file.status === "deleted") {
    return {
      reason: "file_missing",
      status: "rejected"
    };
  }

  const absoluteFilePath = await resolveSafeProjectFilePath(project.path, file.path);

  if (!absoluteFilePath) {
    return {
      reason: "file_missing",
      status: "rejected"
    };
  }

  const settings = getStorage().getAppSettings();

  const editorLaunchConfig = trustedEditorLaunchConfig(settings.editorLaunchConfig);

  if (!editorLaunchConfig) {
    const launchError = await shell.openPath(absoluteFilePath);

    return launchError.length === 0
      ? { status: "opened" }
      : { reason: "launch_failed", status: "rejected" };
  }

  const child = spawn(
    editorLaunchConfig.command,
    editorLaunchConfig.args.map((arg) =>
      expandEditorArg(arg, {
        column: 1,
        filePath: absoluteFilePath,
        line: 1,
        projectPath: project.path
      })
    ),
    {
      detached: true,
      shell: false,
      stdio: "ignore"
    }
  );
  child.unref();

  return { status: "opened" };
}

async function showFileInFinder(
  projectId: string,
  pathName: string
): Promise<OpenFileInEditorResult> {
  return revealStoredProjectFile(projectId, pathName, {
    findProject: (id) => getStorage().getProject(id),
    findReviewFile: async (id, filePath) => {
      const workspace = await loadProjectWorkspace(id);
      return workspace.files.find((candidate) => candidate.path === filePath);
    },
    resolveSafeFilePath: resolveSafeProjectFilePath,
    showItemInFolder: (absoluteFilePath) => {
      shell.showItemInFolder(absoluteFilePath);
    }
  });
}

// The saved text of a file while the caller's target and full-diff hash are current.
async function loadProjectReviewedBaseline(
  projectId: string,
  pathName: string,
  previousPath: string | undefined,
  expectedReviewTargetId: string,
  expectedDiffHash: string
): Promise<ReviewedBaselineView | null> {
  const project = getStorage().getProject(projectId);

  if (!project) {
    return null;
  }

  const reviewTarget = await loadCurrentProjectReviewTarget(project);

  return loadReviewedBaseline({
    currentFile: () =>
      loadCurrentReviewFile(project, reviewTarget, pathName, previousPath),
    expectedDiffHash,
    expectedReviewTargetId,
    git: { readBlobIdAtRef },
    path: pathName,
    ...(previousPath ? { previousPath } : {}),
    repoPath: project.path,
    reviewTarget,
    reviewTargetId: createReviewTargetId(reviewTarget),
    storage: getStorage()
  });
}

async function loadProjectFileDiffForCompanion(
  projectId: string,
  pathName: string
): Promise<LoadedProjectFileDiff | null> {
  const loaded = await loadProjectGitFileDiff(projectId, pathName);

  if (!loaded) {
    return null;
  }

  const { gitDiff, reviewTarget } = loaded;
  const diff = fileDiffFromGit(gitDiff);
  const patch = patchForDiff(diff);
  const summary = summarizePatch(patch);
  const textContent = diff.content.kind === "text" ? diff.content : undefined;

  return {
    content: {
      additions: summary.additions,
      deletions: summary.deletions,
      ...(textContent?.newText !== undefined ? { newText: textContent.newText } : {}),
      ...(textContent?.oldText !== undefined ? { oldText: textContent.oldText } : {}),
      patch,
      path: diff.newPath,
      status: diff.status
    },
    contentKind: diff.content.kind,
    diffHash: createDiffHash(reviewTarget, diff),
    reviewTargetId: createReviewTargetId(reviewTarget)
  };
}

async function loadProjectGitFileDiff(
  projectId: string,
  pathName: string,
  previousPath?: string
): Promise<{
  readonly gitDiff: GitLoadedFileDiff;
  readonly project: StoredProjectRecord;
  readonly reviewTarget: ReviewTarget;
} | null> {
  const project = getStorage().getProject(projectId);

  if (!project) {
    throw new Error(`Project is not stored: ${projectId}`);
  }

  const reviewTarget = await loadCurrentProjectReviewTarget(project);
  const gitDiff = await loadExplicitFileDiff(
    project.path,
    reviewTarget,
    pathName,
    previousPath
  );

  if (!gitDiff) {
    return null;
  }

  return { gitDiff, project, reviewTarget };
}

async function loadProjectFileImage(
  projectId: string,
  pathName: string,
  side: FileImageSide,
  diffHash: string,
  previousPath: string | undefined,
  status: FileDiffStatus
): Promise<FileImageResponse | null> {
  const project = getStorage().getProject(projectId);

  if (!project) {
    throw new Error(`Project is not stored: ${projectId}`);
  }

  return loadValidatedFileImage({
    expectedDiffHash: diffHash,
    loadImage: async () => {
      const loaded = await loadProjectGitFileDiff(projectId, pathName, previousPath);

      if (!loaded) {
        return null;
      }

      const { gitDiff, project: loadedProject, reviewTarget } = loaded;

      if (gitDiff.content.kind !== "binary") {
        return null;
      }

      if (
        (side === "old" && gitDiff.status === "added") ||
        (side === "new" && gitDiff.status === "deleted")
      ) {
        return null;
      }

      const imagePath =
        side === "old" ? (gitDiff.oldPath ?? gitDiff.newPath) : gitDiff.newPath;
      const source =
        side === "new" && reviewTarget.kind === "working_tree"
          ? ({ kind: "worktree", path: imagePath } as const)
          : ({
              kind: "git",
              path: imagePath,
              ref: imageSnapshotRef(reviewTarget, side)
            } as const);
      const image = await loadRasterImageSnapshot(loadedProject.path, source);

      return image
        ? {
            response: {
              image: {
                dataBase64: image.bytes.toString("base64"),
                height: image.height,
                mimeType: image.mimeType,
                width: image.width
              },
              side
            },
            reviewTargetId: createReviewTargetId(reviewTarget)
          }
        : null;
    },
    loadValidationSnapshot: async () => {
      const reviewTarget = await loadCurrentProjectReviewTarget(project);
      const reviewTargetId = createReviewTargetId(reviewTarget);
      const file = await loadCurrentReviewFile(
        project,
        reviewTarget,
        pathName,
        previousPath
      );
      const currentReviewTargetId = createReviewTargetId(
        await loadCurrentProjectReviewTarget(project)
      );

      return file && currentReviewTargetId === reviewTargetId
        ? { diffHash: file.diffHash, reviewTargetId }
        : null;
    },
    preflight: async () => {
      const reviewTarget = await loadCurrentProjectReviewTarget(project);
      const checks = await Promise.all(
        requiredFileImagePreflightSides(side, status).map((candidateSide) =>
          rasterImageSnapshotWithinSizeLimit(
            project.path,
            imageSnapshotSource(reviewTarget, candidateSide, pathName, previousPath)
          )
        )
      );

      return checks.every(Boolean);
    }
  });
}

function imageSnapshotRef(reviewTarget: ReviewTarget, side: FileImageSide): string {
  switch (reviewTarget.kind) {
    case "branch":
      return side === "old" ? reviewTarget.mergeBaseSha : reviewTarget.headSha;
    case "commit":
      return side === "old" ? reviewTarget.parentSha : reviewTarget.commitSha;
    case "working_tree":
      return reviewTarget.headSha;
  }
}

function imageSnapshotSource(
  reviewTarget: ReviewTarget,
  side: FileImageSide,
  pathName: string,
  previousPath: string | undefined
) {
  const imagePath = side === "old" ? (previousPath ?? pathName) : pathName;

  return side === "new" && reviewTarget.kind === "working_tree"
    ? ({ kind: "worktree", path: imagePath } as const)
    : ({
        kind: "git",
        path: imagePath,
        ref: imageSnapshotRef(reviewTarget, side)
      } as const);
}

function upsertOpenedProject(project: ProjectRecord): void {
  invalidateCompanionWorkspace(project.id);
  getProjectSummaryCoordinator().cancel(project.id);
  companionProjectList?.remove(project.id);
  getStorage().upsertProject(project);
  getStorage().appendProjectToTabOrder(project.id);
}

function boundedRepositoryBatch(input: unknown, property: string): readonly string[] {
  const values = readStringArrayProperty(input, property);
  if (values.length > 100) throw new Error("Process at most 100 folders at once.");
  return [...new Set(values)];
}

/**
 * Closes an open tab at most once, then tells every window and the phone.
 * closeProjectIfOpen runs closeProjectTab before its first await.
 */
function closeOpenProject(
  projectId: string,
  reason: ProjectClosedReason
): Promise<boolean> {
  return closeProjectIfOpen({
    closeProjectTab: () => closeProjectTab(projectId),
    isProjectOpen: () =>
      getStorage()
        .listOpenProjects()
        .some((project) => project.id === projectId),
    isShuttingDown: () => isQuitting,
    onProjectClosed: () => {
      emitProjectClosed(projectId, reason);
      broadcastCompanionWorkspaceChanged(projectId, "filesystem");
    },
    onWatcherStopError: (caughtError) => {
      console.error("Failed to stop closed project watcher", caughtError);
    },
    stopProjectWatcher: () => getProjectWatchService().stopProject(projectId)
  });
}

function closeProjectTab(projectId: string): void {
  invalidateCompanionWorkspace(projectId);
  projectSummaryCoordinator?.cancel(projectId);
  companionProjectList?.remove(projectId);
  getStorage().closeProjectTab(projectId);
}

function invalidateCompanionWorkspace(projectId: string): void {
  companionWorkspaceCache.invalidate(projectId);
}

function assertStoredProject(projectId: string): StoredProjectRecord {
  const project = getStorage().getProject(projectId);

  if (!project) {
    throw new Error(`Project is not stored: ${projectId}`);
  }

  return project;
}

async function listInstalledEditorPresetViews(): Promise<readonly EditorPresetView[]> {
  const appPathByName = discoverMacOSApplicationPathsByName({
    homePath: app.getPath("home"),
    platform: process.platform
  });

  return installedEditorPresetViews({
    appPathByName,
    iconDataUrlForAppPath,
    platform: process.platform
  });
}

async function iconDataUrlForAppPath(appPath: string): Promise<string | undefined> {
  const bundledIconDataUrl = await iconDataUrlFromBundle(appPath);

  if (bundledIconDataUrl) {
    return bundledIconDataUrl;
  }

  try {
    const icon = await nativeImageWithTimeout(
      app.getFileIcon(appPath, { size: "normal" }),
      300
    );
    const dataUrl = icon?.toDataURL() ?? "";

    return dataUrl.length > 0 ? dataUrl : undefined;
  } catch {
    return undefined;
  }
}

async function iconDataUrlFromBundle(appPath: string): Promise<string | undefined> {
  const iconPath = macOSBundleIconPath(appPath);

  if (!iconPath) {
    return undefined;
  }

  const thumbnail = await nativeImageWithTimeout(
    nativeImage.createThumbnailFromPath(iconPath, { height: 48, width: 48 }),
    300
  );

  if (thumbnail && !thumbnail.isEmpty()) {
    return thumbnail.toDataURL();
  }

  const icon = nativeImage.createFromPath(iconPath);

  if (icon.isEmpty()) {
    return undefined;
  }

  return icon.resize({ height: 48, width: 48 }).toDataURL();
}

async function nativeImageWithTimeout(
  promise: Promise<NativeImage>,
  timeoutMs: number
): Promise<NativeImage | undefined> {
  return Promise.race([
    promise,
    new Promise<undefined>((resolve) => {
      setTimeout(() => {
        resolve(undefined);
      }, timeoutMs);
    })
  ]);
}

async function loadCurrentReviewFile(
  project: StoredProjectRecord,
  reviewTarget: ReviewTarget,
  pathName: string,
  previousPath?: string
): Promise<{
  readonly baselineEligible: boolean;
  readonly diffHash: string;
  readonly lineageFields: ReviewMarkLineageFields;
  readonly previousPath?: string;
  readonly status: GitFileDiffSummary["status"];
} | null> {
  const summary = await loadExplicitFileSummary(
    project.path,
    reviewTarget,
    pathName,
    previousPath
  );

  if (!summary) {
    return null;
  }

  const diff = fileDiffFromGit(summary);

  return {
    baselineEligible: isBaselineEligible(reviewTarget, summary),
    diffHash: createDiffHash(reviewTarget, diff),
    lineageFields: reviewMarkLineageFields(reviewTarget, diff),
    ...(diff.oldPath ? { previousPath: diff.oldPath } : {}),
    status: summary.status
  };
}

// The recheck half of the excerpt bracket: the file must still hash as validated.
function currentReviewFileDiffHash(
  project: StoredProjectRecord,
  reviewTarget: ReviewTarget,
  pathName: string,
  previousPath?: string
): () => Promise<string | undefined> {
  return async () =>
    (await loadCurrentReviewFile(project, reviewTarget, pathName, previousPath))
      ?.diffHash;
}

async function loadCurrentProjectReviewTarget(
  project: StoredProjectRecord
): Promise<ReviewTarget> {
  return loadExplicitReviewTarget(project.path, selectedReviewSelector(project));
}
