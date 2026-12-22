export { projectFeedbackAttribution } from "./attribution.js";
export {
  ATTRIBUTION_CAPABILITY,
  COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES,
  COMPANION_CAPABILITY_PROJECT_COMMIT_SUBJECT,
  COMPANION_CAPABILITY_PROJECT_IDENTITY,
  COMPANION_CAPABILITY_PROJECT_SUMMARY_STATE,
  COMPANION_CAPABILITY_REPOSITORY_SCAN_STATE,
  COMPANION_CAPABILITY_REVIEW_SINCE,
  COMPANION_CAPABILITY_WORKTREE_LABELS,
  COMPANION_PROTOCOL_VERSION
} from "./version.js";
export {
  decodeBase64Url,
  encodeBase64Url,
  fingerprintPublicKey,
  openEnvelope,
  sealEnvelope,
  shortFingerprint,
  type EncryptedEnvelope,
  type EnvelopeRequestPlain,
  type EnvelopeResponsePlain,
  type OpenEnvelopeInput,
  type OpenEnvelopeResult,
  type SealEnvelopeInput
} from "./envelope.js";
export {
  ENCODED_PUBLIC_KEY_LENGTH,
  isRequestV2,
  openRequestV2,
  sealRequestV2,
  type EncodedKeyPair,
  type EncryptionPurpose,
  type FrameChannelV2,
  type OpenedRequestV2,
  type RequestV2,
  type ResponseV2,
  type SealedRequestV2
} from "./encryption-v2.js";
export {
  readNoiseExchange,
  startNoiseExchange,
  type AesGcmDecryptInput,
  type AesGcmEncryptInput,
  type NoiseCrypto,
  type NoiseKeyPair,
  type NoiseTransport,
  type ReceivedNoiseExchange,
  type StartedNoiseExchange
} from "./noise.js";
export {
  parseCompanionServerEvent,
  parseCreateCommentBody,
  parseCreateFileCommentBody,
  parseDiffTargetBody,
  parseFileImageBody,
  parseMarkReviewedBody,
  parseOpenWorktreeBody,
  parseProjectWorktreeAvailabilityBody,
  parseOpenRepositoriesBody,
  parsePairRequestBody,
  parseReviewedBaselineBody,
  parseReviewNoteTargetBody,
  parseSaveReviewNoteBody,
  parseSetReviewNoteDismissedBody,
  parseUpdateCommentBody,
  type ParseResult
} from "./parse.js";
export {
  normalizeWorktreeLabel,
  parseSetWorktreeLabelBody,
  WORKTREE_LABEL_MAX_CODE_POINTS
} from "./worktree-label.js";

export type CompanionErrorCode =
  | "bad_request"
  | "forbidden"
  | "internal"
  | "not_found"
  | "pairing_expired"
  | "protocol_mismatch"
  | "stale_diff"
  | "unauthorized";

export type CompanionErrorBody = {
  readonly error: {
    readonly code: CompanionErrorCode;
    readonly message: string;
    readonly protocolVersion: number;
  };
};

export type FileDiffStatus =
  "added" | "deleted" | "modified" | "mode_changed" | "renamed";

export type FileDiffContentKind =
  "binary" | "mode_only" | "submodule" | "symlink" | "text";

export type ReviewCommentSide = "additions" | "deletions";
export type FileImageSide = "new" | "old";
export type RasterImageMimeType = "image/jpeg" | "image/png" | "image/webp";

export type RecentProjectView = {
  readonly customLabel?: string;
  readonly defaultBaseRef?: string;
  readonly defaultCommitRef?: string;
  readonly defaultCommitSubject?: string;
  readonly defaultDiffTargetMode?: "branch" | "commit" | "working_tree";
  readonly id: string;
  readonly lastOpenedAt?: string;
  readonly name: string;
  readonly path: string;
  readonly repositoryName?: string;
  readonly reviewSummary?: ProjectReviewSummaryView;
  readonly worktreeName?: string;
};

export type ProjectReviewSummaryView = {
  readonly attentionCount: number;
  readonly progress: ReviewProgressView;
};

export type ReviewProgressView = {
  readonly reviewedVisibleFiles: number;
  readonly totalVisibleReviewableFiles: number;
};

export type ReviewFileView = {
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
  /** Set only for a file changed after review whose reviewed text is saved. */
  readonly sinceReviewAvailable?: true;
  readonly status: FileDiffStatus;
  readonly visible: boolean;
};

export type ReviewedBaselineView = {
  /** True when the old side of the file differs from the old side at review time. */
  readonly baseChanged: boolean;
  /** The diff hash the file had when it was marked; a cache key, never sent back. */
  readonly reviewedDiffHash: string;
  /** The reviewed new-side text. */
  readonly text: string;
};

export type ReviewedBaselineResponse = {
  readonly baseline: ReviewedBaselineView;
};

export type ReviewFileDiffContentView = {
  readonly additions: number;
  readonly deletions: number;
  readonly newText?: string;
  readonly oldText?: string;
  readonly patch: string;
  readonly path: string;
  readonly status: FileDiffStatus;
};

export type FeedbackActor =
  | { readonly kind: "human" }
  | { readonly kind: "agent"; readonly name: string; readonly runId: string };

export type ReviewCommentView = {
  readonly createdBy?: FeedbackActor;
  readonly lastEditedBy?: FeedbackActor;
  readonly body: string;
  readonly createdAt: string;
  readonly diffHash: string;
  readonly id: string;
  readonly lineEnd: number;
  readonly lineStart: number;
  readonly path: string;
  readonly previousPath?: string;
  readonly side: ReviewCommentSide;
  readonly updatedAt: string;
};

export type ReviewFileCommentView = {
  readonly createdBy?: FeedbackActor;
  readonly lastEditedBy?: FeedbackActor;
  readonly body: string;
  readonly createdAt: string;
  readonly diffHash: string;
  readonly id: string;
  readonly path: string;
  readonly previousPath?: string;
  readonly updatedAt: string;
};

export type ReviewNoteView = {
  readonly noteVersion?: string;
  readonly lastEditedBy?: FeedbackActor;
  readonly body: string;
  readonly createdAt: string;
  readonly dismissedAt?: string;
  readonly updatedAt: string;
};

export type ReviewWorkspaceView = {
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

export type PairingQrPayload = {
  readonly addresses: readonly string[];
  readonly expiresAt: string;
  readonly kind: "difftray-pairing";
  readonly protocolVersion: number;
  readonly secret: string;
  readonly serverId: string;
  readonly serverName: string;
  readonly serverPublicKey: string;
};

export type HandshakeResponse = {
  readonly appVersion: string;
  readonly pairingOpen: boolean;
  readonly protocolVersion: number;
  readonly serverId: string;
  readonly serverName: string;
  readonly serverPublicKey: string;
};

export type ServerAddressesResponse = {
  readonly addresses: readonly string[];
};

export type UnpairSelfResponse = {
  readonly revoked: true;
};

export type PairRequestBody = {
  readonly code?: string;
  readonly deviceId: string;
  readonly deviceName: string;
  readonly devicePublicKey: string;
  readonly platform: "android" | "ios";
  readonly protocolVersion: number;
  readonly secret?: string;
};

export type PairApprovedResponse = {
  readonly serverId: string;
  readonly serverName: string;
  readonly status: "approved";
};

export type PairPendingResponse = {
  readonly pairRequestId?: string;
  readonly status: "pending";
};

export type MarkReviewedBody = {
  readonly displayedDiffHash: string;
  readonly path: string;
  readonly previousPath?: string;
  readonly reviewTargetId: string;
};

export type CreateCommentBody = {
  readonly body: string;
  readonly diffHash: string;
  readonly lineEnd: number;
  readonly lineStart: number;
  readonly path: string;
  readonly previousPath?: string;
  readonly reviewTargetId: string;
  readonly side: ReviewCommentSide;
};

export type UpdateCommentBody = {
  readonly body: string;
};

export type CreateFileCommentBody = {
  readonly body: string;
  readonly diffHash: string;
  readonly path: string;
  readonly previousPath?: string;
  readonly reviewTargetId: string;
};

export type SaveReviewNoteBody = {
  readonly body: string;
  readonly reviewTargetId: string;
};

export type SetReviewNoteDismissedBody = {
  readonly dismissed: boolean;
  readonly reviewTargetId: string;
};

export type ReviewNoteTargetBody = {
  readonly reviewTargetId: string;
};

export type FileImageBody = {
  readonly path: string;
  readonly side: FileImageSide;
};

export type ReviewedBaselineBody = {
  readonly diffHash: string;
  readonly expectedReviewTargetId: string;
  readonly path: string;
};

export type DiffTargetBody =
  | { readonly mode: "working_tree" }
  | { readonly mode: "branch"; readonly ref: string }
  | { readonly mode: "commit"; readonly ref: string };

export type WorkspaceSummary = {
  readonly files: readonly {
    readonly invalidated: boolean;
    readonly path: string;
    readonly reviewed: boolean;
  }[];
  readonly progress: ReviewProgressView;
};

export type ProjectsResponse = {
  readonly projects: readonly RecentProjectView[];
  readonly summariesPending?: boolean;
};

export type RepositoryWorktreeView = {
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

export type ProjectWorktreesResponse = {
  /** Present only for clients that negotiated `worktree-labels-v1`. */
  readonly supportsLabels?: true;
  readonly worktrees: readonly RepositoryWorktreeView[];
};

export type ProjectWorktreeAvailabilityBody = {
  readonly projectIds: readonly string[];
};

export type ProjectWorktreeAvailabilityView = {
  readonly hasSiblingWorktrees: boolean;
  readonly projectId: string;
};

export type ProjectWorktreeAvailabilityResponse = {
  readonly availability: readonly ProjectWorktreeAvailabilityView[];
};

export type SetWorktreeLabelBody = {
  readonly label: string | null;
  readonly worktreeId: string;
};

export type SetWorktreeLabelResponse = {
  readonly worktree: RepositoryWorktreeView;
};

export type OpenWorktreeBody = {
  readonly worktreeId: string;
};

export type OpenWorktreeResponse = {
  readonly project: RecentProjectView;
};

export type RepositoryCatalogEntry = {
  readonly displayPath: string;
  readonly id: string;
  readonly lastSeenAt?: string;
  readonly name: string;
  readonly state: "available" | "open";
};

export type RepositoriesResponse = {
  readonly repositories: readonly RepositoryCatalogEntry[];
  readonly scanning?: boolean;
};

export type OpenRepositoriesBody = {
  readonly repositoryIds: readonly string[];
};

export type OpenRepositoriesResponse = {
  readonly failures: readonly {
    readonly reason: "invalid" | "missing" | "unauthorized";
    readonly repositoryId: string;
  }[];
  readonly openedProjects: readonly RecentProjectView[];
};

export type CloseProjectResponse = {
  readonly closed: true;
};

export type WorkspaceResponse = {
  readonly workspace: ReviewWorkspaceView;
};

export type FileDiffResponse = {
  readonly content: ReviewFileDiffContentView;
  readonly contentKind: FileDiffContentKind;
  readonly diffHash: string;
};

export type FileImageResponse = {
  readonly diffHash: string;
  readonly image: {
    readonly dataBase64: string;
    readonly height: number;
    readonly mimeType: RasterImageMimeType;
    readonly width: number;
  };
  readonly side: FileImageSide;
};

export type MarkReviewedResponse =
  | {
      readonly marked: true;
      readonly workspaceSummary: WorkspaceSummary;
    }
  | {
      readonly unmarked: true;
      readonly workspaceSummary: WorkspaceSummary;
    };

export type CommentsResponse = {
  readonly comments: readonly ReviewCommentView[];
};

export type CommentResponse = {
  readonly comment: ReviewCommentView;
};

export type DeleteCommentResponse = {
  readonly deleted: boolean;
};

export type FileCommentResponse = {
  readonly fileComment: ReviewFileCommentView;
};

export type ReviewNoteResponse = {
  readonly reviewNote: ReviewNoteView;
};

export type CommentReportResponse = {
  readonly report: string;
};

export type BranchRefsResponse = {
  readonly refs: readonly string[];
};

export type RecentCommitsResponse = {
  readonly commits: readonly {
    readonly authoredAt?: string;
    readonly sha: string;
    readonly shortSha: string;
    readonly subject: string;
  }[];
};

export type CompanionServerEvent =
  | {
      readonly kind: "hello";
      readonly protocolVersion: number;
      readonly serverName: string;
    }
  | {
      readonly kind: "workspace_changed";
      readonly projectId: string;
      readonly reason: "comments" | "diff_target" | "filesystem" | "review_state";
    }
  | { readonly kind: "device_revoked" }
  | { readonly kind: "server_stopping" };

export type CompanionClientEvent = {
  readonly kind: "ping";
};
