import { posix as posixPath } from "node:path";

import {
  projectFeedbackAttribution,
  COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES,
  COMPANION_CAPABILITY_PROJECT_COMMIT_SUBJECT,
  COMPANION_CAPABILITY_PROJECT_IDENTITY,
  COMPANION_CAPABILITY_PROJECT_SUMMARY_STATE,
  COMPANION_CAPABILITY_REPOSITORY_SCAN_STATE,
  COMPANION_CAPABILITY_REVIEW_SINCE,
  COMPANION_CAPABILITY_WORKTREE_LABELS,
  COMPANION_PROTOCOL_VERSION,
  type CompanionServerEvent,
  type CreateCommentBody,
  type CreateFileCommentBody,
  type DiffTargetBody,
  type FileDiffContentKind,
  type FileDiffStatus,
  type FileImageResponse,
  type MarkReviewedBody,
  type OpenWorktreeBody,
  type OpenRepositoriesBody,
  type OpenRepositoriesResponse,
  type ProjectWorktreeAvailabilityResponse,
  type RecentProjectView,
  type RepositoryCatalogEntry,
  type RepositoryWorktreeView,
  type ReviewCommentView,
  type ReviewFileCommentView,
  type ReviewedBaselineView,
  type ReviewFileDiffContentView,
  type ReviewNoteTargetBody,
  type ReviewNoteView,
  type ReviewWorkspaceView,
  type SaveReviewNoteBody,
  type SetReviewNoteDismissedBody,
  type SetWorktreeLabelBody,
  type UpdateCommentBody,
  type WorkspaceSummary,
  parseCreateCommentBody,
  parseCreateFileCommentBody,
  parseDiffTargetBody,
  parseFileImageBody,
  parseReviewedBaselineBody,
  parseMarkReviewedBody,
  parseOpenWorktreeBody,
  parseOpenRepositoriesBody,
  parseProjectWorktreeAvailabilityBody,
  parsePairRequestBody,
  parseReviewNoteTargetBody,
  parseSaveReviewNoteBody,
  parseSetReviewNoteDismissedBody,
  parseSetWorktreeLabelBody,
  parseUpdateCommentBody
} from "@difftray/companion-protocol";
import type { DifftrayStorage } from "@difftray/storage";

import type {
  CompanionAuthManager,
  CompanionDeviceContext,
  CompanionEnvelopeVerifier,
  PairRequestStatusResult
} from "./auth.js";
import type { RouteDefinition } from "./router.js";
import {
  ExpectedUnavailableWorktreeError,
  generatedWorktreeDisplayName
} from "../repository-worktree-service.js";
import { WorktreeLabelValidationError } from "../worktree-label-service.js";

export class StaleReviewTargetError extends Error {}

export type MarkResult =
  | {
      readonly marked: true;
      readonly workspaceSummary: WorkspaceSummary;
    }
  | {
      readonly stale: true;
      readonly workspace: ReviewWorkspaceView;
    };

export type UnmarkResult =
  | {
      readonly unmarked: true;
      readonly workspaceSummary: WorkspaceSummary;
    }
  | {
      readonly stale: true;
      readonly workspace: ReviewWorkspaceView;
    };

export type CommitInfo = {
  readonly sha: string;
  readonly shortSha: string;
  readonly subject: string;
};

export type CompanionDeps = {
  readonly companionAuth: CompanionAuthManager;
  readonly companionEnvelope: CompanionEnvelopeVerifier;
  readonly storage: DifftrayStorage;
  readonly closeProject: (projectId: string) => Promise<boolean>;
  /** False when the project is not stored or its folder is gone. */
  readonly isProjectAvailable: (projectId: string) => Promise<boolean>;
  readonly loadWorkspaceView: (projectId: string) => Promise<ReviewWorkspaceView>;
  /** Bumped by every selection change or follow of a project; absent counts as 0. */
  readonly selectionGeneration?: (projectId: string) => number;
  readonly loadFileDiff: (
    projectId: string,
    path: string
  ) => Promise<{
    readonly content: ReviewFileDiffContentView;
    readonly contentKind: FileDiffContentKind;
    readonly diffHash: string;
  }>;
  /** Null when no text is saved, or the target, the file hash or eligibility changed. */
  readonly loadReviewedBaseline: (
    projectId: string,
    path: string,
    previousPath: string | undefined,
    expectedReviewTargetId: string,
    expectedDiffHash: string
  ) => Promise<ReviewedBaselineView | null>;
  readonly loadFileImage: (
    projectId: string,
    path: string,
    side: "new" | "old",
    diffHash: string,
    previousPath: string | undefined,
    status: FileDiffStatus
  ) => Promise<FileImageResponse | null>;
  readonly markReviewed: (
    input: MarkReviewedBody & { readonly projectId: string }
  ) => Promise<MarkResult>;
  readonly unmarkReviewed: (
    input: MarkReviewedBody & { readonly projectId: string }
  ) => Promise<UnmarkResult>;
  readonly createComment: (
    input: CreateCommentBody & { readonly projectId: string }
  ) => Promise<ReviewCommentView>;
  readonly updateComment: (
    input: UpdateCommentBody & { readonly commentId: string }
  ) => Promise<ReviewCommentView | null>;
  readonly deleteComment: (id: string) => Promise<boolean>;
  readonly createFileComment: (
    input: CreateFileCommentBody & { readonly projectId: string }
  ) => Promise<ReviewFileCommentView>;
  readonly updateFileComment: (
    input: UpdateCommentBody & { readonly commentId: string }
  ) => Promise<ReviewFileCommentView | null>;
  readonly deleteFileComment: (id: string) => Promise<boolean>;
  readonly saveReviewNote: (
    input: SaveReviewNoteBody & { readonly projectId: string }
  ) => Promise<ReviewNoteView>;
  readonly setReviewNoteDismissed: (
    input: SetReviewNoteDismissedBody & { readonly projectId: string }
  ) => Promise<ReviewNoteView | null>;
  readonly deleteReviewNote: (
    input: ReviewNoteTargetBody & { readonly projectId: string }
  ) => Promise<boolean>;
  readonly commentsReport: (projectId: string) => Promise<string>;
  readonly listServerAddresses: () => readonly string[];
  readonly revokeDevice: (deviceId: string) => void;
  readonly listBranchRefs: (projectId: string) => Promise<readonly string[]>;
  readonly listRecentCommits: (projectId: string) => Promise<readonly CommitInfo[]>;
  readonly updateDiffTarget: (
    projectId: string,
    target: DiffTargetBody
  ) => Promise<ReviewWorkspaceView>;
  readonly listRecentProjects: (options: {
    readonly includeCommitSubject: boolean;
    readonly summaryMode: "background" | "complete";
  }) => Promise<readonly RecentProjectView[]>;
  readonly areProjectSummariesPending?: (projectIds: readonly string[]) => boolean;
  readonly listProjectWorktrees: (
    projectId: string
  ) => Promise<readonly RepositoryWorktreeView[]>;
  readonly listProjectWorktreeAvailability: (
    projectIds: readonly string[]
  ) => Promise<ProjectWorktreeAvailabilityResponse["availability"]>;
  readonly openProjectWorktree: (
    projectId: string,
    body: OpenWorktreeBody
  ) => Promise<RecentProjectView>;
  /** Metadata-only label write; returns the canonical labeled view. */
  readonly setProjectWorktreeLabel: (
    projectId: string,
    body: SetWorktreeLabelBody
  ) => Promise<RepositoryWorktreeView>;
  readonly listRepositoryCatalog: (
    capabilities?: readonly string[]
  ) => Promise<readonly RepositoryCatalogEntry[]>;
  readonly isRepositoryCatalogScanPending?: () => boolean;
  readonly openRepositories: (
    body: OpenRepositoriesBody
  ) => Promise<OpenRepositoriesResponse>;
  readonly notifyDesktopRenderer: (projectId: string) => void;
  readonly serverIdentity: () => {
    readonly appVersion: string;
    readonly serverId: string;
    readonly serverName: string;
    readonly serverPublicKey: string;
  };
};

export type CompanionResponse = {
  readonly body: unknown;
  readonly status: number;
};

export type CompanionHandlerInput = {
  readonly body: unknown;
  readonly capabilities: readonly string[];
  readonly device: CompanionDeviceContext | null;
  /** The phone key of a pairing message in encryption version 2, otherwise null. */
  readonly devicePublicKey: string | null;
  readonly params: ReadonlyMap<string, string>;
  readonly query: URLSearchParams;
};

export type CompanionHandler = (
  input: CompanionHandlerInput
) => Promise<CompanionResponse> | CompanionResponse;

const maxWorkspaceLoadsPerRequest = 3;

export function createCompanionApi(deps: CompanionDeps): readonly RouteDefinition[] {
  const workspaceLoads = new Map<
    string,
    { readonly generation: number; readonly promise: Promise<ReviewWorkspaceView> }
  >();
  const selectionGeneration = (projectId: string) =>
    deps.selectionGeneration?.(projectId) ?? 0;

  // Joins only a read that started under the same selection, so a read begun
  // before a follow or a selection change never answers for the new selection.
  function joinOrLoadWorkspace(
    projectId: string,
    generation: number
  ): Promise<ReviewWorkspaceView> {
    const existing = workspaceLoads.get(projectId);
    if (existing?.generation === generation) {
      return existing.promise;
    }

    const entry = { generation, promise: deps.loadWorkspaceView(projectId) };
    workspaceLoads.set(projectId, entry);
    void entry.promise
      .finally(() => {
        if (workspaceLoads.get(projectId) === entry) workspaceLoads.delete(projectId);
      })
      .catch(() => undefined);
    return entry.promise;
  }

  async function loadWorkspaceSingleFlight(
    projectId: string
  ): Promise<ReviewWorkspaceView> {
    let generation = selectionGeneration(projectId);
    let workspace = await joinOrLoadWorkspace(projectId, generation);
    // The selection changed during the read: read again under the new one,
    // bounded so a selection that never settles still gets an answer.
    for (let load = 1; load < maxWorkspaceLoadsPerRequest; load += 1) {
      const current = selectionGeneration(projectId);
      if (current === generation) break;
      generation = current;
      workspace = await joinOrLoadWorkspace(projectId, generation);
    }
    return workspace;
  }

  const routes: RouteDefinition[] = [
    {
      handler: () => handshakeResponse(deps),
      method: "GET",
      path: "/companion/v1/handshake"
    },
    {
      handler: () => handshakeResponse(deps),
      method: "GET",
      path: "/companion/v2/handshake"
    },
    {
      handler: ({ body }) => {
        const openedPairEnvelope = deps.companionEnvelope.openPairRequestEnvelope(body);

        if (!openedPairEnvelope.ok) {
          return {
            body: companionError("unauthorized", "Unauthorized"),
            status: 401
          };
        }

        return sealPairResponse(
          deps,
          openedPairEnvelope.devicePublicKey,
          pairDevice(deps, openedPairEnvelope.body, openedPairEnvelope.devicePublicKey)
        );
      },
      method: "POST",
      path: "/companion/v1/pair"
    },
    {
      handler: () => ({
        body: { addresses: deps.listServerAddresses() },
        status: 200
      }),
      method: "GET",
      path: "/companion/v1/server/addresses",
      requiresAuth: true
    },
    {
      handler: ({ device }) => {
        if (!device) {
          return {
            body: companionError("unauthorized", "Unauthorized"),
            status: 401
          };
        }

        deps.revokeDevice(device.deviceId);

        return {
          body: { revoked: true },
          status: 200
        };
      },
      method: "DELETE",
      path: "/companion/v1/devices/self",
      requiresAuth: true
    },
    {
      handler: ({ params }) => {
        const result = deps.companionAuth.getPairRequestStatus(
          params.get("pairRequestId") ?? ""
        );
        const response = pairStatusResponse(deps, result);

        return result.status === "approved" || result.status === "pending"
          ? sealPairResponse(deps, result.devicePublicKey, response)
          : response;
      },
      method: "GET",
      path: "/companion/v1/pair/:pairRequestId"
    },
    {
      handler: async ({ body, params, query }) => {
        const projectId = params.get("projectId");
        const requestedPath = query.get("path") ?? readFileDiffPath(body);

        if (!projectId || !requestedPath || !isSafeRelativePath(requestedPath)) {
          return {
            body: companionError("not_found", "File diff not found"),
            status: 404
          };
        }

        const workspace = await loadWorkspaceSingleFlight(projectId);
        const file = workspace.files.find(
          (candidate) => candidate.path === requestedPath
        );

        if (!file) {
          return {
            body: companionError("not_found", "File diff not found"),
            status: 404
          };
        }

        return {
          body: await deps.loadFileDiff(projectId, requestedPath),
          status: 200
        };
      },
      method: "GET",
      path: "/companion/v1/projects/:projectId/files/diff",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseReviewedBaselineBody(body);
        const notFound = {
          body: companionError("not_found", "Reviewed baseline not found"),
          status: 404
        };

        if (!parsed.ok) {
          return badRequest(parsed.error);
        }

        const request = parsed.value;

        if (!projectId || !isSafeRelativePath(request.path)) {
          return notFound;
        }

        if (!(await deps.isProjectAvailable(projectId))) {
          return notFound;
        }

        try {
          const workspace = await loadWorkspaceSingleFlight(projectId);
          const file = workspace.files.find(
            (candidate) => candidate.path === request.path
          );

          // The phone must show this target and this file state, and the file must be flagged.
          if (
            workspace.reviewTarget.id !== request.expectedReviewTargetId ||
            file?.diffHash !== request.diffHash ||
            file.sinceReviewAvailable !== true
          ) {
            return notFound;
          }

          const baseline = await deps.loadReviewedBaseline(
            projectId,
            request.path,
            file.previousPath,
            request.expectedReviewTargetId,
            request.diffHash
          );

          if (!(await deps.isProjectAvailable(projectId))) {
            return notFound;
          }

          return baseline ? { body: { baseline }, status: 200 } : notFound;
        } catch (caughtError) {
          if (!(await deps.isProjectAvailable(projectId))) {
            return notFound;
          }

          throw caughtError;
        }
      },
      method: "GET",
      path: "/companion/v1/projects/:projectId/files/reviewed-baseline",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseFileImageBody(body);

        if (!parsed.ok) {
          return badRequest(parsed.error);
        }

        if (!projectId || !isSafeRelativePath(parsed.value.path)) {
          return {
            body: companionError("not_found", "File image not found"),
            status: 404
          };
        }

        const workspace = await loadWorkspaceSingleFlight(projectId);
        const file = workspace.files.find(
          (candidate) => candidate.path === parsed.value.path
        );

        if (!file) {
          return {
            body: companionError("not_found", "File image not found"),
            status: 404
          };
        }

        const image = await deps.loadFileImage(
          projectId,
          parsed.value.path,
          parsed.value.side,
          file.diffHash,
          file.previousPath,
          file.status
        );

        return image
          ? { body: image, status: 200 }
          : {
              body: companionError("not_found", "File image not found"),
              status: 404
            };
      },
      method: "GET",
      path: "/companion/v1/projects/:projectId/files/image",
      requiresAuth: true
    },
    {
      handler: async ({ capabilities }) => {
        const supportsBackgroundSummaries = capabilities.includes(
          COMPANION_CAPABILITY_PROJECT_SUMMARY_STATE
        );
        const projects = await deps.listRecentProjects({
          includeCommitSubject: capabilities.includes(
            COMPANION_CAPABILITY_PROJECT_COMMIT_SUBJECT
          ),
          summaryMode: supportsBackgroundSummaries ? "background" : "complete"
        });

        return {
          body: {
            projects: projects.map((project) =>
              projectForCapabilities(project, capabilities)
            ),
            ...(supportsBackgroundSummaries &&
            deps.areProjectSummariesPending?.(projects.map((project) => project.id))
              ? { summariesPending: true }
              : {})
          },
          status: 200
        };
      },
      method: "GET",
      path: "/companion/v1/projects",
      requiresAuth: true
    },
    {
      handler: async ({ params }) => {
        const projectId = params.get("projectId");

        if (!projectId || !(await deps.closeProject(projectId))) {
          return {
            body: companionError("not_found", "Project not found"),
            status: 404
          };
        }

        return {
          body: { closed: true },
          status: 200
        };
      },
      method: "DELETE",
      path: "/companion/v1/projects/:projectId",
      requiresAuth: true
    },
    {
      handler: async ({ capabilities }) => ({
        body: {
          repositories: await deps.listRepositoryCatalog(capabilities),
          ...(capabilities.includes(COMPANION_CAPABILITY_REPOSITORY_SCAN_STATE) &&
          deps.isRepositoryCatalogScanPending?.()
            ? { scanning: true }
            : {})
        },
        status: 200
      }),
      method: "GET",
      path: "/companion/v1/repositories",
      requiresAuth: true
    },
    {
      handler: async ({ body, capabilities }) => {
        const parsed = parseOpenRepositoriesBody(body);

        if (!parsed.ok) {
          return badRequest(parsed.error);
        }

        const result = await deps.openRepositories(parsed.value);

        return {
          body: {
            ...result,
            openedProjects: result.openedProjects.map((project) =>
              projectForCapabilities(project, capabilities)
            )
          },
          status: 200
        };
      },
      method: "POST",
      path: "/companion/v1/projects/open",
      requiresAuth: true
    },
    {
      handler: async ({ body }) => {
        const parsed = parseProjectWorktreeAvailabilityBody(body);

        if (!parsed.ok) {
          return badRequest(parsed.error);
        }

        if (
          parsed.value.projectIds.some((projectId) => !deps.storage.getProject(projectId))
        ) {
          return {
            body: companionError("not_found", "Project not found"),
            status: 404
          };
        }

        return {
          body: {
            availability: await deps.listProjectWorktreeAvailability(
              parsed.value.projectIds
            )
          },
          status: 200
        };
      },
      method: "POST",
      path: "/companion/v1/projects/worktree-availability",
      requiresAuth: true
    },
    {
      handler: async ({ body, capabilities, params }) => {
        const projectId = params.get("projectId");

        if (!capabilities.includes(COMPANION_CAPABILITY_WORKTREE_LABELS)) {
          return badRequest(
            `Worktree labels require ${COMPANION_CAPABILITY_WORKTREE_LABELS}`
          );
        }

        const parsed = parseSetWorktreeLabelBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }

        if (!deps.storage.getProject(projectId)) {
          return {
            body: companionError("not_found", "Project not found"),
            status: 404
          };
        }

        try {
          return {
            body: {
              worktree: await deps.setProjectWorktreeLabel(projectId, parsed.value)
            },
            status: 200
          };
        } catch (error) {
          if (error instanceof WorktreeLabelValidationError) {
            return badRequest(error.message);
          }

          if (!(error instanceof ExpectedUnavailableWorktreeError)) {
            throw error;
          }

          return {
            body: companionError("not_found", "Worktree is no longer available"),
            status: 404
          };
        }
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/worktrees/label",
      requiresAuth: true
    },
    {
      handler: async ({ capabilities, params }) => {
        const projectId = params.get("projectId");

        if (!projectId) {
          return {
            body: companionError("not_found", "Project not found"),
            status: 404
          };
        }

        if (!deps.storage.getProject(projectId)) {
          return {
            body: companionError("not_found", "Project not found"),
            status: 404
          };
        }

        try {
          return {
            body: capabilities.includes(COMPANION_CAPABILITY_WORKTREE_LABELS)
              ? {
                  supportsLabels: true,
                  worktrees: await deps.listProjectWorktrees(projectId)
                }
              : {
                  worktrees: (await deps.listProjectWorktrees(projectId)).map(
                    legacyWorktreeView
                  )
                },
            status: 200
          };
        } catch (error) {
          if (!(error instanceof ExpectedUnavailableWorktreeError)) {
            throw error;
          }

          return {
            body: companionError("not_found", "Project not found"),
            status: 404
          };
        }
      },
      method: "GET",
      path: "/companion/v1/projects/:projectId/worktrees",
      requiresAuth: true
    },
    {
      handler: async ({ body, capabilities, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseOpenWorktreeBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }

        try {
          return {
            body: {
              project: projectForCapabilities(
                await deps.openProjectWorktree(projectId, parsed.value),
                capabilities
              )
            },
            status: 200
          };
        } catch (error) {
          if (!(error instanceof ExpectedUnavailableWorktreeError)) {
            throw error;
          }

          return {
            body: companionError("not_found", "Worktree is no longer available"),
            status: 404
          };
        }
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/worktrees/open",
      requiresAuth: true
    },
    {
      handler: async ({ capabilities, params }) => {
        const projectId = params.get("projectId");

        const workspaceNotFound = {
          body: companionError("not_found", "Workspace not found"),
          status: 404
        };

        if (!projectId || !(await deps.isProjectAvailable(projectId))) {
          return workspaceNotFound;
        }

        // The folder can vanish while Git runs: recheck after the load, on
        // failure and on success, so the phone sees a 404 and leaves.
        let workspace: ReviewWorkspaceView;
        try {
          workspace = await loadWorkspaceSingleFlight(projectId);
        } catch (caughtError) {
          if (!(await deps.isProjectAvailable(projectId))) return workspaceNotFound;
          throw caughtError;
        }

        if (!(await deps.isProjectAvailable(projectId))) {
          return workspaceNotFound;
        }

        return {
          body: {
            workspace: workspaceForCapabilities(workspace, capabilities)
          },
          status: 200
        };
      },
      method: "GET",
      path: "/companion/v1/projects/:projectId/workspace",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseMarkReviewedBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }

        const result = await deps.markReviewed({ ...parsed.value, projectId });

        return "stale" in result
          ? { body: companionError("stale_diff", "Displayed diff is stale"), status: 409 }
          : { body: result, status: 200 };
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/reviews/mark",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseMarkReviewedBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }

        const result = await deps.unmarkReviewed({ ...parsed.value, projectId });

        return "stale" in result
          ? { body: companionError("stale_diff", "Displayed diff is stale"), status: 409 }
          : { body: result, status: 200 };
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/reviews/unmark",
      requiresAuth: true
    },
    {
      handler: async ({ params }) => {
        const projectId = params.get("projectId");

        if (!projectId) {
          return {
            body: companionError("not_found", "Comments not found"),
            status: 404
          };
        }

        return {
          body: {
            comments: withoutOutdatedItems(
              (await loadWorkspaceSingleFlight(projectId)).comments
            )
          },
          status: 200
        };
      },
      method: "GET",
      path: "/companion/v1/projects/:projectId/comments",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseCreateCommentBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }
        if (parsed.value.body.length > 20_000) {
          return badRequest("Comment body is too long");
        }
        if (parsed.value.body.trim().length === 0) {
          return badRequest("Comment body is required");
        }

        return {
          body: { comment: await deps.createComment({ ...parsed.value, projectId }) },
          status: 200
        };
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/comments",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const commentId = params.get("commentId");
        const parsed = parseUpdateCommentBody(body);

        if (!commentId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing commentId" : parsed.error);
        }
        if (parsed.value.body.length > 20_000) {
          return badRequest("Comment body is too long");
        }
        if (parsed.value.body.trim().length === 0) {
          return badRequest("Comment body is required");
        }

        const comment = await deps.updateComment({ ...parsed.value, commentId });

        return comment
          ? { body: { comment: withoutOutdated(comment) }, status: 200 }
          : { body: companionError("not_found", "Comment not found"), status: 404 };
      },
      method: "PATCH",
      path: "/companion/v1/comments/:commentId",
      requiresAuth: true
    },
    {
      handler: async ({ params }) => {
        const commentId = params.get("commentId");

        if (!commentId) {
          return {
            body: companionError("not_found", "Comment not found"),
            status: 404
          };
        }

        return (await deps.deleteComment(commentId))
          ? {
              body: { deleted: true },
              status: 200
            }
          : {
              body: companionError("not_found", "Comment not found"),
              status: 404
            };
      },
      method: "DELETE",
      path: "/companion/v1/comments/:commentId",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseCreateFileCommentBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }
        if (parsed.value.body.length > 20_000) {
          return badRequest("Comment body is too long");
        }
        if (parsed.value.body.trim().length === 0) {
          return badRequest("Comment body is required");
        }

        return await staleTargetAsConflict(async () => ({
          body: {
            fileComment: await deps.createFileComment({ ...parsed.value, projectId })
          },
          status: 200
        }));
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/file-comments",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const commentId = params.get("commentId");
        const parsed = parseUpdateCommentBody(body);

        if (!commentId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing commentId" : parsed.error);
        }
        if (parsed.value.body.length > 20_000) {
          return badRequest("Comment body is too long");
        }
        if (parsed.value.body.trim().length === 0) {
          return badRequest("Comment body is required");
        }

        return await staleTargetAsConflict(async () => {
          const fileComment = await deps.updateFileComment({
            ...parsed.value,
            commentId
          });

          return fileComment
            ? { body: { fileComment: withoutOutdated(fileComment) }, status: 200 }
            : {
                body: companionError("not_found", "File comment not found"),
                status: 404
              };
        });
      },
      method: "PATCH",
      path: "/companion/v1/file-comments/:commentId",
      requiresAuth: true
    },
    {
      handler: async ({ params }) => {
        const commentId = params.get("commentId");

        if (!commentId) {
          return {
            body: companionError("not_found", "File comment not found"),
            status: 404
          };
        }

        return await staleTargetAsConflict(async () =>
          (await deps.deleteFileComment(commentId))
            ? { body: { deleted: true }, status: 200 }
            : {
                body: companionError("not_found", "File comment not found"),
                status: 404
              }
        );
      },
      method: "DELETE",
      path: "/companion/v1/file-comments/:commentId",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseSaveReviewNoteBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }
        if (parsed.value.body.length > 20_000) {
          return badRequest("Comment body is too long");
        }
        if (parsed.value.body.trim().length === 0) {
          return badRequest("Comment body is required");
        }

        return await staleTargetAsConflict(async () => ({
          body: { reviewNote: await deps.saveReviewNote({ ...parsed.value, projectId }) },
          status: 200
        }));
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/review-note",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseSetReviewNoteDismissedBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }

        return await staleTargetAsConflict(async () => {
          const reviewNote = await deps.setReviewNoteDismissed({
            ...parsed.value,
            projectId
          });

          return reviewNote
            ? { body: { reviewNote }, status: 200 }
            : {
                body: companionError("not_found", "Review note not found"),
                status: 404
              };
        });
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/review-note/dismissal",
      requiresAuth: true
    },
    {
      handler: async ({ body, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseReviewNoteTargetBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }

        return await staleTargetAsConflict(async () =>
          (await deps.deleteReviewNote({ ...parsed.value, projectId }))
            ? { body: { deleted: true }, status: 200 }
            : {
                body: companionError("not_found", "Review note not found"),
                status: 404
              }
        );
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/review-note/delete",
      requiresAuth: true
    },
    {
      handler: async ({ params }) => {
        const projectId = params.get("projectId");

        if (!projectId) {
          return {
            body: companionError("not_found", "Comment report not found"),
            status: 404
          };
        }

        return {
          body: { report: await deps.commentsReport(projectId) },
          status: 200
        };
      },
      method: "GET",
      path: "/companion/v1/projects/:projectId/comments/report",
      requiresAuth: true
    },
    {
      handler: async ({ params }) => {
        const projectId = params.get("projectId");

        if (!projectId) {
          return {
            body: companionError("not_found", "Branches not found"),
            status: 404
          };
        }

        return {
          body: { refs: await deps.listBranchRefs(projectId) },
          status: 200
        };
      },
      method: "GET",
      path: "/companion/v1/projects/:projectId/branches",
      requiresAuth: true
    },
    {
      handler: async ({ params }) => {
        const projectId = params.get("projectId");

        if (!projectId) {
          return {
            body: companionError("not_found", "Commits not found"),
            status: 404
          };
        }

        return {
          body: { commits: await deps.listRecentCommits(projectId) },
          status: 200
        };
      },
      method: "GET",
      path: "/companion/v1/projects/:projectId/commits",
      requiresAuth: true
    },
    {
      handler: async ({ body, capabilities, params }) => {
        const projectId = params.get("projectId");
        const parsed = parseDiffTargetBody(body);

        if (!projectId || !parsed.ok) {
          return badRequest(parsed.ok ? "Missing projectId" : parsed.error);
        }

        return {
          body: {
            workspace: workspaceForCapabilities(
              await deps.updateDiffTarget(projectId, parsed.value),
              capabilities
            )
          },
          status: 200
        };
      },
      method: "POST",
      path: "/companion/v1/projects/:projectId/diff-target",
      requiresAuth: true
    }
  ];
  return routes.map((route) => ({
    ...route,
    handler: async (input) => {
      const response = await route.handler(input);
      return {
        ...response,
        body: projectFeedbackAttribution(response.body, input.capabilities)
      };
    }
  }));
}

/** Removes label metadata that strict legacy parsers reject. */
function legacyProjectView(project: RecentProjectView): RecentProjectView {
  const legacyProject = { ...project } as Record<string, unknown>;
  delete legacyProject.customLabel;
  return legacyProject as RecentProjectView;
}

/** Removes label metadata and restores the generated worktree name. */
function legacyWorktreeView(worktree: RepositoryWorktreeView): RepositoryWorktreeView {
  const legacyWorktree = {
    ...worktree,
    displayName: generatedWorktreeDisplayName(worktree)
  } as Record<string, unknown>;
  delete legacyWorktree.customLabel;
  return legacyWorktree as RepositoryWorktreeView;
}

function projectForCapabilities(
  project: RecentProjectView,
  capabilities: readonly string[]
): RecentProjectView {
  const compatibleProject = {
    ...(capabilities.includes(COMPANION_CAPABILITY_WORKTREE_LABELS)
      ? project
      : legacyProjectView(project))
  } as Record<string, unknown>;
  if (!capabilities.includes(COMPANION_CAPABILITY_PROJECT_IDENTITY)) {
    delete compatibleProject.repositoryName;
    delete compatibleProject.worktreeName;
  }
  if (!capabilities.includes(COMPANION_CAPABILITY_PROJECT_COMMIT_SUBJECT)) {
    delete compatibleProject.defaultCommitSubject;
  }
  return compatibleProject as RecentProjectView;
}

function workspaceForCapabilities(
  workspace: ReviewWorkspaceView,
  capabilities: readonly string[]
): ReviewWorkspaceView {
  const compatibleWorkspace = {
    ...workspace,
    project: projectForCapabilities(workspace.project, capabilities)
  } as Record<string, unknown>;
  // Desktop-only; the phone parses the workspace with exact key lists.
  delete compatibleWorkspace.followedCommit;
  // The phone would draw outdated comments at their old lines.
  compatibleWorkspace.comments = withoutOutdatedItems(workspace.comments);
  if (workspace.fileComments) {
    compatibleWorkspace.fileComments = withoutOutdatedItems(workspace.fileComments);
  }
  if (!capabilities.includes(COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES)) {
    delete compatibleWorkspace.fileComments;
    delete compatibleWorkspace.reviewNote;
  }
  if (!capabilities.includes(COMPANION_CAPABILITY_REVIEW_SINCE)) {
    // Shipped phones parse each file with an exact key list.
    compatibleWorkspace.files = workspace.files.map((file) => {
      const copy = { ...file } as Record<string, unknown>;
      delete copy.sinceReviewAvailable;
      return copy;
    });
  }
  return compatibleWorkspace as ReviewWorkspaceView;
}

/** Drops desktop-only outdated comments, which the phone never receives. */
function withoutOutdatedItems<T extends object>(items: readonly T[]): T[] {
  return items.filter((item) => !("outdated" in item));
}

/**
 * A copy of the view without the desktop-only outdated key, for a phone that
 * edits a comment it held from before the comment became outdated.
 */
function withoutOutdated<T extends object>(view: T): T {
  const copy = { ...view } as Record<string, unknown>;
  delete copy.outdated;
  return copy as T;
}

async function staleTargetAsConflict(
  run: () => Promise<CompanionResponse>
): Promise<CompanionResponse> {
  try {
    return await run();
  } catch (error) {
    if (!(error instanceof StaleReviewTargetError)) {
      throw error;
    }

    return {
      body: companionError("stale_diff", "Displayed diff is stale"),
      status: 409
    };
  }
}

function badRequest(message: string): CompanionResponse {
  return {
    body: companionError("bad_request", message),
    status: 400
  };
}

/** The pairing calls of encryption version 2; the router decrypts and encrypts them. */
export function createPairingRoutesV2(deps: CompanionDeps): readonly RouteDefinition[] {
  return [
    {
      handler: ({ body, devicePublicKey }) => pairDevice(deps, body, devicePublicKey),
      method: "POST",
      path: "/companion/v1/pair"
    },
    {
      handler: ({ devicePublicKey, params }) =>
        pairStatusResponse(
          deps,
          deps.companionAuth.getPairRequestStatus(
            params.get("pairRequestId") ?? "",
            devicePublicKey
          )
        ),
      method: "GET",
      path: "/companion/v1/pair/:pairRequestId"
    }
  ];
}

function handshakeResponse(deps: CompanionDeps): CompanionResponse {
  const identity = deps.serverIdentity();

  return {
    body: {
      appVersion: identity.appVersion,
      pairingOpen: false,
      protocolVersion: COMPANION_PROTOCOL_VERSION,
      serverId: identity.serverId,
      serverName: identity.serverName,
      serverPublicKey: identity.serverPublicKey
    },
    status: 200
  };
}

function pairDevice(
  deps: CompanionDeps,
  body: unknown,
  senderPublicKey: string | null
): CompanionResponse {
  const parsed = parsePairRequestBody(body);

  if (!parsed.ok) {
    return badRequest(parsed.error);
  }

  if (parsed.value.devicePublicKey !== senderPublicKey) {
    return badRequest("devicePublicKey must match envelope sender");
  }

  if (parsed.value.protocolVersion !== COMPANION_PROTOCOL_VERSION) {
    return {
      body: companionError("protocol_mismatch", "Unsupported protocol version"),
      status: 400
    };
  }

  const result = deps.companionAuth.pairDevice(parsed.value);

  if (result.status === "approved") {
    return pairApprovedResponse(deps);
  }

  if (result.status === "pending") {
    return {
      body: {
        pairRequestId: result.pairRequestId,
        status: "pending"
      },
      status: 202
    };
  }

  return {
    body: companionError(
      result.reason === "pairing_expired" ? "pairing_expired" : "unauthorized",
      pairingFailureMessage(result.reason)
    ),
    status: 401
  };
}

function pairStatusResponse(
  deps: CompanionDeps,
  result: PairRequestStatusResult
): CompanionResponse {
  if (result.status === "pending") {
    return { body: { status: "pending" }, status: 200 };
  }

  if (result.status === "approved") {
    return pairApprovedResponse(deps);
  }

  if (result.status === "denied") {
    return {
      body: companionError("forbidden", "Pair request was denied"),
      status: 403
    };
  }

  return result.reason === "pairing_expired"
    ? {
        body: companionError("pairing_expired", "Pairing has expired"),
        status: 410
      }
    : {
        body: companionError("not_found", "Pair request not found"),
        status: 404
      };
}

function pairApprovedResponse(deps: CompanionDeps): CompanionResponse {
  const identity = deps.serverIdentity();

  return {
    body: {
      serverId: identity.serverId,
      serverName: identity.serverName,
      status: "approved"
    },
    status: 200
  };
}

function sealPairResponse(
  deps: CompanionDeps,
  devicePublicKey: string,
  response: CompanionResponse
): CompanionResponse {
  return {
    body: deps.companionEnvelope.sealPairResponseEnvelope({
      body: response.body,
      devicePublicKey
    }),
    status: response.status
  };
}

function pairingFailureMessage(
  reason: "locked" | "not_found" | "pairing_expired" | "wrong_code"
): string {
  switch (reason) {
    case "locked":
      return "Pairing is locked after too many incorrect codes";
    case "not_found":
    case "pairing_expired":
      return "Pairing has expired";
    case "wrong_code":
      return "Pairing code is incorrect";
  }
}

function readFileDiffPath(body: unknown): string | null {
  if (typeof body !== "object" || body === null) {
    return null;
  }

  const path = (body as { readonly path?: unknown }).path;

  return typeof path === "string" ? path : null;
}

export function companionError(
  code:
    | "bad_request"
    | "forbidden"
    | "internal"
    | "not_found"
    | "pairing_expired"
    | "protocol_mismatch"
    | "stale_diff"
    | "unauthorized",
  message: string
): {
  readonly error: {
    readonly code: typeof code;
    readonly message: string;
    readonly protocolVersion: number;
  };
} {
  return {
    error: {
      code,
      message,
      protocolVersion: COMPANION_PROTOCOL_VERSION
    }
  };
}

export function isSafeRelativePath(input: string): boolean {
  if (input.length === 0 || posixPath.isAbsolute(input) || input.includes("\\")) {
    return false;
  }

  return !input.split("/").some((part) => part === "" || part === "." || part === "..");
}

export type ConnectedDevice = {
  readonly devicePk: string;
  readonly send: (event: CompanionServerEvent) => void;
};
