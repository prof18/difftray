import {
  applyAgentFeedbackBatch,
  findAgentFeedbackReceipt,
  type AgentFeedbackBatch,
  type AgentReceiptKey,
  type AgentFeedbackReceipt
} from "./agent-feedback-store.js";
export {
  AgentFeedbackConflictError,
  type AgentFeedbackBatch,
  type AgentReceiptKey,
  type AgentFeedbackReceipt,
  type AgentBatchItem
} from "./agent-feedback-store.js";
export { type FeedbackActor } from "./records.js";
import {
  listAgentFeedbackPage,
  type AgentFeedbackPageInput,
  type AgentFeedbackPage
} from "./agent-feedback-read-store.js";
export {
  StaleAgentFeedbackError,
  type AgentFeedbackPageInput,
  type AgentFeedbackPage,
  type StoredAgentFeedbackView
} from "./agent-feedback-read-store.js";
import { DatabaseSync } from "node:sqlite";
import {
  getReviewNoteSnapshot,
  type ReviewNoteSnapshot
} from "./review-note-revisions.js";
import {
  createAgentReviewContext,
  getAgentReviewContext,
  pruneAgentReviewContexts,
  type AgentReviewContextRecord,
  type CreateAgentReviewContextOptions
} from "./agent-context-store.js";

export { type ReviewNoteSnapshot } from "./review-note-revisions.js";
export {
  AgentContextCapacityError,
  type AgentReviewContextRecord
} from "./agent-context-store.js";

import {
  clearProjectWorktreeIdentity,
  deleteProject,
  getProject,
  getProjectRepositoryKey,
  getReviewTarget,
  listProjectsByCommonGitDir,
  listProjectsMissingCommonGitDir,
  listRecentProjects,
  setProjectCommonGitDir,
  updateProjectDefaultDiffTarget,
  upsertProject,
  upsertReviewTarget
} from "./project-store.js";
import {
  type ProjectRecord,
  type ProjectRepositoryKey,
  type StoredProjectWithRepositoryKey,
  type ReviewTargetRecord,
  type StoredProjectRecord,
  type StoredReviewTargetRecord,
  type CompanionDeviceInput,
  type CompanionDeviceRecord,
  type CreateReviewCommentInput,
  type CreateReviewFileCommentInput,
  type ReviewCommentRecord,
  type ReviewFileCommentRecord,
  type ReviewMarkInput,
  type ReviewMarkRecord,
  type ReviewNoteRecord,
  type SaveReviewNoteInput
} from "./records.js";
import {
  findCompanionDeviceByPublicKey,
  listCompanionDevices,
  revokeCompanionDevice,
  touchCompanionDeviceLastSeen,
  upsertCompanionDevice
} from "./companion-device-store.js";
import {
  createReviewComment,
  createReviewFileComment,
  deleteReviewComment,
  deleteReviewFileComment,
  deleteReviewNote,
  getReviewComment,
  getReviewFileComment,
  getReviewNote,
  isReviewed,
  deleteLineageReviewMarks,
  listLineageReviewMarks,
  listReviewComments,
  listReviewFileComments,
  listReviewMarks,
  markReviewed,
  saveReviewNote,
  setReviewNoteDismissed,
  unmarkLineageReviewed,
  unmarkReviewed,
  updateReviewComment,
  updateReviewFileComment
} from "./review-store.js";
import { runMigrations } from "./schema.js";
import {
  deleteReviewBaseline,
  deleteUnmarkedReviewBaselines,
  findReviewBaseline,
  reconcileReviewBaselines,
  saveReviewBaseline,
  type FindReviewBaselineInput,
  type ReconcileReviewBaselinesInput,
  type ReviewBaselineCapture,
  type ReviewBaselineRecord
} from "./review-baseline-store.js";
export type {
  FindReviewBaselineInput,
  ReconcileReviewBaselinesInput,
  ReviewBaselineCapture,
  ReviewBaselineRecord
} from "./review-baseline-store.js";
import {
  applyCommitCarry,
  findCommitReviewTarget,
  followProjectCommitRef,
  initReviewTargetAnchor,
  listCommitPairingCandidates,
  listReviewTargetsRewrittenTo,
  moveReviewComments,
  moveReviewFileComments,
  moveReviewMarks,
  moveReviewNote,
  setReviewTargetAnchor,
  setReviewTargetRewrittenTo,
  updateReviewTargetAnchorTip,
  type ApplyCommitCarryInput,
  type MoveReviewCommentsInput,
  type MoveReviewFileCommentsInput,
  type MoveReviewMarksInput,
  type MoveReviewNoteInput,
  type ReviewTargetAnchor
} from "./feedback-move-store.js";
import {
  advanceLearnCursor,
  deleteLearnCursor,
  deleteOrphanedLearnCursor,
  getLearnCursor,
  type AdvanceLearnCursorResult
} from "./learn-cursor-store.js";
import {
  listLearnHistoryRows,
  listLearnReviewTargets,
  type LearnHistoryQueryInput,
  type LearnHistoryRows
} from "./learn-history-store.js";
import {
  getWorktreeLabel,
  listWorktreeLabels,
  resetWorktreeLabel,
  setWorktreeLabel,
  type SetWorktreeLabelInput,
  type WorktreeLabelRecord
} from "./worktree-label-store.js";
import {
  addRepositorySearchRoot,
  beginRepositoryRootScan,
  countAvailableRepositoriesForRoot,
  failRepositoryRootScan,
  getRepositoryCatalogEntry,
  listRepositoryCatalog,
  listRepositorySearchRoots,
  removeRepositorySearchRoot,
  replaceRepositoryCatalogForRoot,
  type RepositoryCatalogCandidate,
  type RepositoryCatalogRecord,
  type RepositorySearchRootRecord
} from "./repository-catalog-store.js";
import { type AppSettingsRecord, type ProjectSettingsRecord } from "./settings.js";
import {
  applyProjectTabOrder,
  appendProjectToTabOrder,
  getProjectTabOrder,
  initializeProjectTabs,
  removeProjectFromTabOrder,
  upsertProjectTabOrder
} from "./project-tab-order.js";
import {
  getAppSettings,
  getCompanionFutureMessageTimes,
  getCompanionServerKeyPair,
  getProjectSettings,
  setCompanionFutureMessageTimes,
  type CompanionMessageTimes,
  type CompanionServerKeyPairRecord,
  upsertAppSettings,
  upsertCompanionServerKeyPair,
  upsertProjectSettings
} from "./settings-store.js";

export {
  bootstrapStorageFromExistingProfile,
  replaceStorageFromExistingProfile
} from "./profile-bootstrap.js";

export {
  applyProjectTabOrder,
  parseStoredProjectTabOrder,
  reconcileProjectTabOrder,
  sanitizeProjectTabOrder
} from "./project-tab-order.js";

export {
  type CompanionDeviceInput,
  type CompanionDeviceRecord,
  type CreateReviewCommentInput,
  type CreateReviewFileCommentInput,
  type ProjectRecord,
  type ProjectRepositoryKey,
  type ReviewCommentRecord,
  type ReviewCommentSide,
  type ReviewFileCommentRecord,
  type ReviewMarkInput,
  type ReviewMarkRecord,
  type ReviewNoteRecord,
  type ReviewTargetRecord,
  type SaveReviewNoteInput,
  type StoredProjectRecord,
  type StoredProjectWithRepositoryKey,
  type StoredReviewTargetRecord
} from "./records.js";

export {
  type AppSettingsRecord,
  type DiffMode,
  type EditorLaunchConfig,
  type ProjectSettingsRecord,
  type ReviewResetTrigger,
  type ThemeMode
} from "./settings.js";
export {
  type CompanionMessageTimes,
  type CompanionServerKeyPairRecord
} from "./settings-store.js";
export type {
  RepositoryCatalogCandidate,
  RepositoryCatalogRecord,
  RepositorySearchRootRecord
} from "./repository-catalog-store.js";
export { repositoryDiscoveryVersion } from "./repository-catalog-store.js";
export type {
  SetWorktreeLabelInput,
  WorktreeLabelRecord
} from "./worktree-label-store.js";
export type { AdvanceLearnCursorResult } from "./learn-cursor-store.js";
export type {
  ApplyCommitCarryInput,
  CommentMove,
  FileCommentMove,
  MarkMove,
  MoveReviewCommentsInput,
  MoveReviewFileCommentsInput,
  MoveReviewMarksInput,
  MoveReviewNoteInput,
  ReviewTargetAnchor
} from "./feedback-move-store.js";
export type {
  LearnHistoryProjectInput,
  LearnHistoryQueryInput,
  LearnHistoryRow,
  LearnHistoryRows
} from "./learn-history-store.js";

export type VerifyAndMarkReviewedInput = {
  readonly baseline?: ReviewBaselineCapture;
  readonly contentFingerprint?: string;
  readonly currentDiffHash: string;
  readonly displayedDiffHash: string;
  readonly lineageId?: string;
  readonly path: string;
  readonly previousPath?: string;
  readonly projectId: string;
  readonly reviewTargetId: string;
};

export type VerifyAndMarkReviewedResult =
  | {
      readonly marked: false;
      readonly reason: "stale_diff";
    }
  | {
      readonly marked: true;
    };

export type VerifyAndUnmarkReviewedInput = {
  readonly contentFingerprint?: string;
  readonly currentDiffHash: string;
  readonly displayedDiffHash: string;
  readonly lineageId?: string;
  readonly path: string;
  readonly reviewTargetId: string;
};

export type VerifyAndUnmarkReviewedResult =
  | {
      readonly reason: "stale_diff";
      readonly unmarked: false;
    }
  | {
      readonly unmarked: true;
    };

export type DifftrayStorage = {
  readonly advanceLearnCursor: (
    commonGitDir: string,
    cursorAt: string
  ) => AdvanceLearnCursorResult;
  readonly deleteLearnCursor: (commonGitDir: string) => void;
  readonly getLearnCursor: (commonGitDir: string) => string | null;
  readonly applyAgentFeedbackBatch: (input: AgentFeedbackBatch) => AgentFeedbackReceipt;
  readonly findAgentFeedbackReceipt: (
    key: AgentReceiptKey
  ) => AgentFeedbackReceipt | null;
  readonly listAgentFeedbackPage: (input: AgentFeedbackPageInput) => AgentFeedbackPage;
  readonly createAgentReviewContext: (
    record: AgentReviewContextRecord,
    options: CreateAgentReviewContextOptions
  ) => void;
  readonly getAgentReviewContext: (id: string) => AgentReviewContextRecord | null;
  readonly pruneAgentReviewContexts: (now: number) => number;
  readonly getReviewNoteSnapshot: (scopeId: string) => ReviewNoteSnapshot;
  readonly addRepositorySearchRoot: (path: string) => RepositorySearchRootRecord;
  readonly beginRepositoryRootScan: (rootId: string) => void;
  readonly close: () => void;
  readonly closeProjectTab: (id: string) => void;
  readonly clearProjectWorktreeIdentity: (projectId: string) => void;
  readonly countAvailableRepositoriesForRoot: (rootId: string) => number;
  readonly createReviewComment: (input: CreateReviewCommentInput) => ReviewCommentRecord;
  readonly deleteReviewComment: (id: string) => boolean;
  readonly createReviewFileComment: (
    input: CreateReviewFileCommentInput
  ) => ReviewFileCommentRecord;
  readonly deleteReviewFileComment: (id: string) => boolean;
  readonly deleteReviewNote: (scopeId: string) => boolean;
  readonly findCompanionDeviceByPublicKey: (
    publicKey: string
  ) => CompanionDeviceRecord | null;
  readonly findReviewBaseline: (
    input: FindReviewBaselineInput
  ) => ReviewBaselineRecord | null;
  readonly getAppSettings: () => AppSettingsRecord;
  /** Times of accepted companion messages that were later than their arrival. */
  readonly getCompanionFutureMessageTimes: () => CompanionMessageTimes;
  readonly getCompanionServerKeyPair: () => CompanionServerKeyPairRecord | null;
  readonly getProject: (id: string) => StoredProjectRecord | null;
  readonly getProjectByPath: (path: string) => StoredProjectRecord | null;
  readonly getProjectRepositoryKey: (projectId: string) => ProjectRepositoryKey | null;
  readonly getProjectSettings: (projectId: string) => ProjectSettingsRecord;
  readonly getProjectTabOrder: () => readonly string[];
  readonly getReviewComment: (id: string) => ReviewCommentRecord | null;
  readonly getReviewFileComment: (id: string) => ReviewFileCommentRecord | null;
  readonly getReviewNote: (scopeId: string) => ReviewNoteRecord | null;
  readonly getReviewTarget: (id: string) => StoredReviewTargetRecord | null;
  readonly getWorktreeLabel: (worktreeId: string) => WorktreeLabelRecord | null;
  readonly forgetProject: (id: string) => void;
  readonly failRepositoryRootScan: (rootId: string, message: string) => void;
  readonly getRepositoryCatalogEntry: (id: string) => RepositoryCatalogRecord | null;
  readonly isReviewed: (
    reviewTargetId: string,
    path: string,
    currentDiffHash: string
  ) => boolean;
  readonly listCompanionDevices: () => readonly CompanionDeviceRecord[];
  readonly listKnownProjects: () => readonly StoredProjectRecord[];
  readonly listLearnHistoryRows: (input: LearnHistoryQueryInput) => LearnHistoryRows;
  readonly listLearnReviewTargets: (
    projectId: string
  ) => readonly StoredReviewTargetRecord[];
  readonly listProjectsByCommonGitDir: (
    commonGitDir: string
  ) => readonly StoredProjectWithRepositoryKey[];
  readonly listProjectsMissingCommonGitDir: () => readonly StoredProjectRecord[];
  readonly listOpenProjects: () => readonly StoredProjectRecord[];
  readonly listRepositoryCatalog: () => readonly RepositoryCatalogRecord[];
  readonly listRepositorySearchRoots: () => readonly RepositorySearchRootRecord[];
  readonly listReviewComments: (reviewTargetId: string) => readonly ReviewCommentRecord[];
  readonly listReviewFileComments: (
    reviewTargetId: string
  ) => readonly ReviewFileCommentRecord[];
  readonly listRecentProjects: () => readonly StoredProjectRecord[];
  readonly listLineageReviewMarks: (lineageId: string) => readonly ReviewMarkRecord[];
  readonly setReviewTargetAnchor: (
    reviewTargetId: string,
    anchor: ReviewTargetAnchor
  ) => void;
  readonly initReviewTargetAnchor: (
    reviewTargetId: string,
    anchor: ReviewTargetAnchor
  ) => boolean;
  readonly updateReviewTargetAnchorTip: (
    reviewTargetId: string,
    input: { readonly expectedTipSha: string | null; readonly tipSha: string }
  ) => boolean;
  readonly listCommitPairingCandidates: (input: {
    readonly projectId: string;
    readonly excludeReviewTargetId: string;
    readonly since: string;
  }) => readonly StoredReviewTargetRecord[];
  readonly setReviewTargetRewrittenTo: (
    reviewTargetId: string,
    sha: string | null
  ) => void;
  readonly followProjectCommitRef: (
    projectId: string,
    refs: { readonly fromRef: string; readonly toRef: string }
  ) => boolean;
  readonly listReviewTargetsRewrittenTo: (input: {
    readonly projectId: string;
    readonly sha: string;
  }) => readonly StoredReviewTargetRecord[];
  readonly findCommitReviewTarget: (input: {
    readonly projectId: string;
    readonly commitSha: string;
  }) => StoredReviewTargetRecord | null;
  readonly moveReviewMarks: (input: MoveReviewMarksInput) => void;
  readonly moveReviewComments: (input: MoveReviewCommentsInput) => void;
  readonly moveReviewFileComments: (input: MoveReviewFileCommentsInput) => void;
  readonly moveReviewNote: (input: MoveReviewNoteInput) => boolean;
  readonly applyCommitCarry: (input: ApplyCommitCarryInput) => boolean;
  readonly deleteLineageReviewMarks: (
    lineageId: string,
    paths: readonly string[],
    keepReviewTargetId: string,
    writtenBefore: string
  ) => void;
  readonly listReviewMarks: (reviewTargetId: string) => readonly ReviewMarkRecord[];
  readonly reconcileReviewBaselines: (
    input: ReconcileReviewBaselinesInput
  ) => ReadonlySet<string>;
  readonly listWorktreeLabels: (
    worktreePaths: readonly string[]
  ) => readonly WorktreeLabelRecord[];
  readonly markReviewed: (input: ReviewMarkInput) => void;
  readonly saveReviewNote: (input: SaveReviewNoteInput) => ReviewNoteRecord;
  readonly setProjectCommonGitDir: (
    projectId: string,
    commonGitDir: string,
    since: string | null,
    rootCommit: string | null
  ) => void;
  readonly setReviewNoteDismissed: (
    scopeId: string,
    dismissed: boolean
  ) => ReviewNoteRecord | null;
  readonly unmarkReviewed: (
    reviewTargetId: string,
    path: string,
    reviewedDiffHash: string
  ) => void;
  readonly updateProjectDefaultDiffTarget: (
    projectId: string,
    target:
      | {
          readonly mode: "branch";
          readonly ref: string;
        }
      | {
          readonly mode: "commit";
          readonly ref: string;
        }
      | {
          readonly mode: "working_tree";
        }
  ) => void;
  readonly updateReviewComment: (id: string, body: string) => ReviewCommentRecord | null;
  readonly updateReviewFileComment: (
    id: string,
    body: string
  ) => ReviewFileCommentRecord | null;
  readonly appendProjectToTabOrder: (projectId: string) => void;
  readonly removeProjectFromTabOrder: (projectId: string) => void;
  readonly removeRepositorySearchRoot: (rootId: string) => void;
  readonly replaceRepositoryCatalogForRoot: (
    rootId: string,
    candidates: readonly RepositoryCatalogCandidate[]
  ) => void;
  readonly resetWorktreeLabel: (worktreeId: string) => boolean;
  readonly revokeCompanionDevice: (id: string) => void;
  readonly setWorktreeLabel: (input: SetWorktreeLabelInput) => WorktreeLabelRecord;
  readonly touchCompanionDeviceLastSeen: (id: string) => void;
  readonly upsertProject: (project: ProjectRecord) => void;
  readonly setCompanionFutureMessageTimes: (times: CompanionMessageTimes) => void;
  readonly upsertAppSettings: (settings: AppSettingsRecord) => void;
  readonly upsertCompanionDevice: (device: CompanionDeviceInput) => void;
  readonly upsertCompanionServerKeyPair: (keyPair: CompanionServerKeyPairRecord) => void;
  readonly upsertProjectTabOrder: (projectIds: readonly string[]) => void;
  readonly upsertProjectSettings: (settings: ProjectSettingsRecord) => void;
  readonly upsertReviewTarget: (target: ReviewTargetRecord) => void;
  readonly verifyAndMarkReviewed: (
    input: VerifyAndMarkReviewedInput
  ) => VerifyAndMarkReviewedResult;
  readonly verifyAndUnmarkReviewed: (
    input: VerifyAndUnmarkReviewedInput
  ) => VerifyAndUnmarkReviewedResult;
};

export function openStorage(filename: string): DifftrayStorage {
  const db = new DatabaseSync(filename);
  db.exec("PRAGMA foreign_keys = ON");
  runMigrations(db);
  initializeProjectTabs(db, listRecentProjects(db));

  return {
    advanceLearnCursor: (commonGitDir, cursorAt) =>
      advanceLearnCursor(db, commonGitDir, cursorAt),
    deleteLearnCursor: (commonGitDir) => deleteLearnCursor(db, commonGitDir),
    getLearnCursor: (commonGitDir) => getLearnCursor(db, commonGitDir),
    listAgentFeedbackPage: (input) => listAgentFeedbackPage(db, input),
    createAgentReviewContext: (record, options) =>
      createAgentReviewContext(db, record, options),
    getAgentReviewContext: (id) => getAgentReviewContext(db, id),
    pruneAgentReviewContexts: (now) => pruneAgentReviewContexts(db, now),
    applyAgentFeedbackBatch: (input) => applyAgentFeedbackBatch(db, input),
    findAgentFeedbackReceipt: (key) => findAgentFeedbackReceipt(db, key),
    getReviewNoteSnapshot: (scopeId) => getReviewNoteSnapshot(db, scopeId),
    addRepositorySearchRoot: (rootPath) => addRepositorySearchRoot(db, rootPath),
    beginRepositoryRootScan: (rootId) => beginRepositoryRootScan(db, rootId),
    close: () => {
      db.close();
    },
    closeProjectTab: (id) => {
      removeProjectFromTabOrder(db, id);
    },
    clearProjectWorktreeIdentity: (projectId) => {
      clearProjectWorktreeIdentity(db, projectId);
    },
    countAvailableRepositoriesForRoot: (rootId) =>
      countAvailableRepositoriesForRoot(db, rootId),
    createReviewComment: (input) => createReviewComment(db, input),
    deleteReviewComment: (id) => deleteReviewComment(db, id),
    createReviewFileComment: (input) => createReviewFileComment(db, input),
    deleteReviewFileComment: (id) => deleteReviewFileComment(db, id),
    deleteReviewNote: (scopeId) => deleteReviewNote(db, scopeId),
    findCompanionDeviceByPublicKey: (publicKey) =>
      findCompanionDeviceByPublicKey(db, publicKey),
    findReviewBaseline: (input) => findReviewBaseline(db, input),
    getAppSettings: () => getAppSettings(db),
    getCompanionFutureMessageTimes: () => getCompanionFutureMessageTimes(db),
    getCompanionServerKeyPair: () => getCompanionServerKeyPair(db),
    getProject: (id) => getProject(db, "id", id),
    getProjectByPath: (projectPath) => getProject(db, "path", projectPath),
    getProjectRepositoryKey: (projectId) => getProjectRepositoryKey(db, projectId),
    getProjectSettings: (projectId) => getProjectSettings(db, projectId),
    getProjectTabOrder: () => getProjectTabOrder(db),
    getReviewComment: (id) => getReviewComment(db, id),
    getReviewFileComment: (id) => getReviewFileComment(db, id),
    getReviewNote: (scopeId) => getReviewNote(db, scopeId),
    getReviewTarget: (id) => getReviewTarget(db, id),
    getWorktreeLabel: (worktreeId) => getWorktreeLabel(db, worktreeId),
    forgetProject: (id) => {
      db.exec("begin immediate");

      try {
        const commonGitDir = getProjectRepositoryKey(db, id)?.commonGitDir ?? null;
        removeProjectFromTabOrder(db, id);
        deleteProject(db, id);
        deleteOrphanedLearnCursor(db, commonGitDir);
        db.exec("commit");
      } catch (error) {
        db.exec("rollback");
        throw error;
      }
    },
    failRepositoryRootScan: (rootId, message) =>
      failRepositoryRootScan(db, rootId, message),
    getRepositoryCatalogEntry: (id) => getRepositoryCatalogEntry(db, id),
    isReviewed: (reviewTargetId, filePath, currentDiffHash) =>
      isReviewed(db, reviewTargetId, filePath, currentDiffHash),
    listCompanionDevices: () => listCompanionDevices(db),
    listKnownProjects: () => listRecentProjects(db),
    listLearnHistoryRows: (input) => listLearnHistoryRows(db, input),
    listLearnReviewTargets: (projectId) => listLearnReviewTargets(db, projectId),
    listProjectsByCommonGitDir: (commonGitDir) =>
      listProjectsByCommonGitDir(db, commonGitDir),
    listProjectsMissingCommonGitDir: () => listProjectsMissingCommonGitDir(db),
    listOpenProjects: () =>
      applyProjectTabOrder(listRecentProjects(db), getProjectTabOrder(db)),
    listRepositoryCatalog: () => listRepositoryCatalog(db),
    listRepositorySearchRoots: () => listRepositorySearchRoots(db),
    listReviewComments: (reviewTargetId) => listReviewComments(db, reviewTargetId),
    listReviewFileComments: (reviewTargetId) =>
      listReviewFileComments(db, reviewTargetId),
    listRecentProjects: () => listRecentProjects(db),
    listLineageReviewMarks: (lineageId) => listLineageReviewMarks(db, lineageId),
    setReviewTargetAnchor: (reviewTargetId, anchor) => {
      setReviewTargetAnchor(db, reviewTargetId, anchor);
    },
    initReviewTargetAnchor: (reviewTargetId, anchor) =>
      initReviewTargetAnchor(db, reviewTargetId, anchor),
    updateReviewTargetAnchorTip: (reviewTargetId, input) =>
      updateReviewTargetAnchorTip(db, reviewTargetId, input),
    listCommitPairingCandidates: (input) => listCommitPairingCandidates(db, input),
    setReviewTargetRewrittenTo: (reviewTargetId, sha) => {
      setReviewTargetRewrittenTo(db, reviewTargetId, sha);
    },
    followProjectCommitRef: (projectId, refs) =>
      followProjectCommitRef(db, projectId, refs),
    listReviewTargetsRewrittenTo: (input) => listReviewTargetsRewrittenTo(db, input),
    findCommitReviewTarget: (input) => findCommitReviewTarget(db, input),
    moveReviewMarks: (input) => {
      moveReviewMarks(db, input);
    },
    moveReviewComments: (input) => {
      moveReviewComments(db, input);
    },
    moveReviewFileComments: (input) => {
      moveReviewFileComments(db, input);
    },
    moveReviewNote: (input) => moveReviewNote(db, input),
    applyCommitCarry: (input) => applyCommitCarry(db, input),
    deleteLineageReviewMarks: (lineageId, paths, keepReviewTargetId, writtenBefore) =>
      deleteLineageReviewMarks(db, lineageId, paths, keepReviewTargetId, writtenBefore),
    listReviewMarks: (reviewTargetId) => listReviewMarks(db, reviewTargetId),
    reconcileReviewBaselines: (input) => reconcileReviewBaselines(db, input),
    listWorktreeLabels: (worktreePaths) => listWorktreeLabels(db, worktreePaths),
    markReviewed: (input) => {
      markReviewed(db, input);
    },
    saveReviewNote: (input) => saveReviewNote(db, input),
    setProjectCommonGitDir: (projectId, commonGitDir, since, rootCommit) =>
      setProjectCommonGitDir(db, projectId, commonGitDir, since, rootCommit),
    setReviewNoteDismissed: (scopeId, dismissed) =>
      setReviewNoteDismissed(db, scopeId, dismissed),
    unmarkReviewed: (reviewTargetId, filePath, reviewedDiffHash) => {
      unmarkReviewed(db, reviewTargetId, filePath, reviewedDiffHash);
    },
    updateProjectDefaultDiffTarget: (projectId, target) => {
      updateProjectDefaultDiffTarget(db, projectId, target);
    },
    updateReviewComment: (id, body) => updateReviewComment(db, id, body),
    updateReviewFileComment: (id, body) => updateReviewFileComment(db, id, body),
    appendProjectToTabOrder: (projectId) => {
      appendProjectToTabOrder(db, projectId);
    },
    removeProjectFromTabOrder: (projectId) => {
      removeProjectFromTabOrder(db, projectId);
    },
    removeRepositorySearchRoot: (rootId) => removeRepositorySearchRoot(db, rootId),
    replaceRepositoryCatalogForRoot: (rootId, candidates) =>
      replaceRepositoryCatalogForRoot(db, rootId, candidates),
    resetWorktreeLabel: (worktreeId) => resetWorktreeLabel(db, worktreeId),
    setWorktreeLabel: (input) => setWorktreeLabel(db, input),
    revokeCompanionDevice: (id) => {
      revokeCompanionDevice(db, id);
    },
    touchCompanionDeviceLastSeen: (id) => {
      touchCompanionDeviceLastSeen(db, id);
    },
    upsertProject: (project) => {
      upsertProject(db, project);
    },
    setCompanionFutureMessageTimes: (times) => {
      setCompanionFutureMessageTimes(db, times);
    },
    upsertAppSettings: (settings) => {
      upsertAppSettings(db, settings);
    },
    upsertCompanionDevice: (device) => {
      upsertCompanionDevice(db, device);
    },
    upsertCompanionServerKeyPair: (keyPair) => {
      upsertCompanionServerKeyPair(db, keyPair);
    },
    upsertProjectTabOrder: (projectIds) => {
      upsertProjectTabOrder(db, projectIds);
    },
    upsertProjectSettings: (settings) => {
      upsertProjectSettings(db, settings);
    },
    upsertReviewTarget: (target) => {
      upsertReviewTarget(db, target);
    },
    verifyAndMarkReviewed: (input) => {
      if (input.currentDiffHash !== input.displayedDiffHash) {
        return {
          marked: false,
          reason: "stale_diff"
        };
      }

      const mark = {
        ...(input.lineageId ? { lineageId: input.lineageId } : {}),
        ...(input.contentFingerprint
          ? { contentFingerprint: input.contentFingerprint }
          : {}),
        path: input.path,
        ...(input.previousPath ? { previousPath: input.previousPath } : {}),
        projectId: input.projectId,
        reviewedDiffHash: input.currentDiffHash,
        reviewTargetId: input.reviewTargetId
      };
      db.exec("begin immediate");
      try {
        markReviewed(db, mark);
        if (input.baseline) {
          saveReviewBaseline(db, { ...mark, baseline: input.baseline });
        } else {
          deleteReviewBaseline(db, mark);
        }
        db.exec("commit");
      } catch (error) {
        db.exec("rollback");
        throw error;
      }

      return { marked: true };
    },
    verifyAndUnmarkReviewed: (input) => {
      if (input.currentDiffHash !== input.displayedDiffHash) {
        return {
          reason: "stale_diff",
          unmarked: false
        };
      }

      db.exec("begin immediate");
      try {
        unmarkReviewed(db, input.reviewTargetId, input.path, input.currentDiffHash);
        if (input.lineageId && input.contentFingerprint) {
          unmarkLineageReviewed(
            db,
            input.lineageId,
            input.path,
            input.contentFingerprint
          );
        }
        deleteUnmarkedReviewBaselines(db, {
          ...(input.lineageId && input.contentFingerprint
            ? {
                contentFingerprint: input.contentFingerprint,
                lineageId: input.lineageId
              }
            : {}),
          path: input.path,
          reviewedDiffHash: input.currentDiffHash,
          reviewTargetId: input.reviewTargetId
        });
        db.exec("commit");
      } catch (error) {
        db.exec("rollback");
        throw error;
      }

      return { unmarked: true };
    }
  };
}
