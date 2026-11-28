export type FeedbackActor =
  | { readonly kind: "human" }
  | { readonly kind: "agent"; readonly name: string; readonly runId: string };

export type ProjectRecord = {
  readonly defaultBaseRef?: string;
  readonly defaultCommitRef?: string;
  readonly defaultDiffTargetMode?: "branch" | "commit" | "working_tree";
  readonly id: string;
  readonly lastOpenedAt?: string;
  readonly name: string;
  readonly path: string;
  readonly repositoryName?: string;
  readonly worktreeName?: string;
};

export type StoredProjectRecord = ProjectRecord & {
  readonly createdAt: string;
  readonly updatedAt: string;
};

export type ProjectRepositoryKey = {
  readonly commonGitDir: string | null;
  readonly commonGitDirSince: string | null;
  readonly repositoryRootCommit: string | null;
};

export type StoredProjectWithRepositoryKey = StoredProjectRecord & ProjectRepositoryKey;

export type ReviewTargetRecord = {
  readonly baseRefName?: string;
  readonly baseRefSha?: string;
  readonly commitSha?: string;
  readonly commitShortSha?: string;
  readonly commitSubject?: string;
  readonly headKind: "ref" | "working_tree";
  readonly headRefName?: string;
  readonly headRefSha?: string;
  readonly id: string;
  readonly mergeBaseSha?: string;
  readonly mode: "branch" | "commit" | "working_tree";
  readonly parentSha?: string;
  readonly projectId: string;
};

export type StoredReviewTargetRecord = ReviewTargetRecord & {
  readonly anchorBranch?: string;
  readonly anchorTipSha?: string;
  readonly createdAt: string;
  readonly lastUsedAt: string;
  readonly rewrittenToSha?: string;
};

export type ReviewMarkInput = {
  readonly contentFingerprint?: string;
  readonly lineageId?: string;
  readonly path: string;
  readonly previousPath?: string;
  readonly projectId: string;
  readonly reviewedDiffHash: string;
  readonly reviewTargetId: string;
};

export type ReviewMarkRecord = {
  readonly contentFingerprint?: string;
  readonly path: string;
  readonly previousPath?: string;
  readonly reviewedDiffHash: string;
  readonly reviewTargetId: string;
};

export type ReviewCommentSide = "additions" | "deletions";

export type CreateReviewCommentInput = {
  readonly actor?: FeedbackActor;
  readonly body: string;
  readonly diffHash: string;
  readonly excerptJson?: string | null;
  readonly lineEnd: number;
  readonly lineStart: number;
  readonly path: string;
  readonly previousPath?: string;
  readonly projectId: string;
  readonly reviewTargetId: string;
  readonly side: ReviewCommentSide;
};

export type ReviewCommentRecord = Omit<
  CreateReviewCommentInput,
  "actor" | "excerptJson"
> & {
  readonly createdBy: FeedbackActor;
  readonly excerptJson: string | null;
  readonly lastEditedBy: FeedbackActor;
  readonly createdAt: string;
  readonly id: string;
  readonly outdatedAt: string | null;
  readonly updatedAt: string;
};

export type CreateReviewFileCommentInput = {
  readonly actor?: FeedbackActor;
  readonly body: string;
  readonly diffHash: string;
  readonly excerptJson?: string | null;
  readonly path: string;
  readonly previousPath?: string;
  readonly projectId: string;
  readonly reviewTargetId: string;
};

export type ReviewFileCommentRecord = Omit<
  CreateReviewFileCommentInput,
  "actor" | "excerptJson"
> & {
  readonly createdBy: FeedbackActor;
  readonly excerptJson: string | null;
  readonly lastEditedBy: FeedbackActor;
  readonly createdAt: string;
  readonly id: string;
  readonly outdatedAt: string | null;
  readonly updatedAt: string;
};

export type SaveReviewNoteInput = {
  readonly actor?: FeedbackActor;
  readonly body: string;
  readonly excerptJson?: string | null;
  readonly projectId: string;
  readonly scopeId: string;
};

export type ReviewNoteRecord = {
  readonly lastEditedBy: FeedbackActor;
  readonly body: string;
  readonly bodySavedAt: string | null;
  readonly createdAt: string;
  readonly dismissedAt?: string;
  readonly excerptJson: string | null;
  readonly projectId: string;
  readonly scopeId: string;
  readonly updatedAt: string;
};

export type CompanionDeviceInput = {
  readonly id: string;
  readonly name: string;
  readonly platform: string;
  readonly publicKey: string;
};

export type CompanionDeviceRecord = CompanionDeviceInput & {
  readonly createdAt: string;
  readonly lastSeenAt?: string;
  readonly revokedAt?: string;
};
