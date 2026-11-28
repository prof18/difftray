import type { FeedbackActor, ProjectRepositoryKey } from "./records.js";
import { clampFileListWidth, type ProjectSettingsRecord } from "./settings.js";
import type {
  ReviewCommentRecord,
  ReviewCommentSide,
  ReviewFileCommentRecord,
  ReviewMarkRecord,
  ReviewNoteRecord,
  StoredProjectRecord,
  StoredReviewTargetRecord
} from "./index.js";

export type ProjectRow = {
  readonly common_git_dir?: null | string;
  readonly common_git_dir_since?: null | string;
  readonly created_at: string;
  readonly default_base_ref: null | string;
  readonly default_commit_ref: null | string;
  readonly default_diff_target_mode: "branch" | "commit" | "working_tree";
  readonly id: string;
  readonly last_opened_at: null | string;
  readonly name: string;
  readonly path: string;
  readonly repository_name: null | string;
  readonly worktree_name: null | string;
  readonly repository_root_commit?: null | string;
  readonly updated_at: string;
};

export type ReviewTargetRow = {
  readonly base_ref_name: null | string;
  readonly base_ref_sha: null | string;
  readonly commit_sha: null | string;
  readonly commit_short_sha: null | string;
  readonly commit_subject: null | string;
  readonly created_at: string;
  readonly head_kind: "ref" | "working_tree";
  readonly head_ref_name: null | string;
  readonly head_ref_sha: null | string;
  readonly id: string;
  readonly last_used_at: string;
  readonly merge_base_sha: null | string;
  readonly mode: "branch" | "commit" | "working_tree";
  readonly parent_sha: null | string;
  readonly project_id: string;
  readonly anchor_branch?: null | string;
  readonly anchor_tip_sha?: null | string;
  readonly rewritten_to_sha?: null | string;
};

export type ProjectSettingsRow = {
  readonly auto_collapse_hunks_over: number;
  readonly default_diff_mode: string;
  readonly editor_launch_config_json: null | string;
  readonly file_list_collapsed: 0 | 1;
  readonly file_list_width: number;
  readonly hide_whitespace_only_changes: 0 | 1;
  readonly notify_on_drift: 0 | 1;
  readonly project_id: string;
  readonly review_reset_trigger: string;
  readonly show_generated_files: 0 | 1;
};

export type ReviewMarkRow = {
  readonly content_fingerprint: null | string;
  readonly path: string;
  readonly previous_path: null | string;
  readonly reviewed_diff_hash: string;
  readonly review_target_id: string;
};

export type ReviewCommentRow = {
  readonly created_by_json: null | string;
  readonly last_edited_by_json: null | string;
  readonly body: string;
  readonly created_at: string;
  readonly diff_hash: string;
  readonly excerpt_json?: null | string;
  readonly id: string;
  readonly line_end: number;
  readonly line_start: number;
  readonly outdated_at?: null | string;
  readonly path: string;
  readonly previous_path: null | string;
  readonly project_id: string;
  readonly review_target_id: string;
  readonly side: ReviewCommentSide;
  readonly updated_at: string;
};

export type ReviewFileCommentRow = {
  readonly created_by_json: null | string;
  readonly last_edited_by_json: null | string;
  readonly body: string;
  readonly created_at: string;
  readonly diff_hash: string;
  readonly excerpt_json?: null | string;
  readonly id: string;
  readonly outdated_at?: null | string;
  readonly path: string;
  readonly previous_path: null | string;
  readonly project_id: string;
  readonly review_target_id: string;
  readonly updated_at: string;
};

export type ReviewNoteRow = {
  readonly last_edited_by_json: null | string;
  readonly body: string;
  readonly body_saved_at?: null | string;
  readonly created_at: string;
  readonly dismissed_at: null | string;
  readonly excerpt_json?: null | string;
  readonly project_id: string;
  readonly scope_id: string;
  readonly updated_at: string;
};

export function projectFromRow(row: ProjectRow): StoredProjectRecord {
  return {
    createdAt: row.created_at,
    ...(row.default_base_ref ? { defaultBaseRef: row.default_base_ref } : {}),
    ...(row.default_commit_ref ? { defaultCommitRef: row.default_commit_ref } : {}),
    defaultDiffTargetMode: row.default_diff_target_mode,
    id: row.id,
    ...(row.last_opened_at ? { lastOpenedAt: row.last_opened_at } : {}),
    name: row.name,
    path: row.path,
    ...(row.repository_name ? { repositoryName: row.repository_name } : {}),
    ...(row.worktree_name ? { worktreeName: row.worktree_name } : {}),
    updatedAt: row.updated_at
  };
}

export function projectRepositoryKeyFromRow(row: ProjectRow): ProjectRepositoryKey {
  return {
    commonGitDir: row.common_git_dir ?? null,
    commonGitDirSince: row.common_git_dir_since ?? null,
    repositoryRootCommit: row.repository_root_commit ?? null
  };
}

export function reviewTargetFromRow(row: ReviewTargetRow): StoredReviewTargetRecord {
  return {
    ...(row.anchor_branch ? { anchorBranch: row.anchor_branch } : {}),
    ...(row.anchor_tip_sha ? { anchorTipSha: row.anchor_tip_sha } : {}),
    ...(row.base_ref_name ? { baseRefName: row.base_ref_name } : {}),
    ...(row.base_ref_sha ? { baseRefSha: row.base_ref_sha } : {}),
    ...(row.commit_sha ? { commitSha: row.commit_sha } : {}),
    ...(row.commit_short_sha ? { commitShortSha: row.commit_short_sha } : {}),
    ...(row.commit_subject ? { commitSubject: row.commit_subject } : {}),
    createdAt: row.created_at,
    headKind: row.head_kind,
    ...(row.head_ref_name ? { headRefName: row.head_ref_name } : {}),
    ...(row.head_ref_sha ? { headRefSha: row.head_ref_sha } : {}),
    id: row.id,
    lastUsedAt: row.last_used_at,
    ...(row.merge_base_sha ? { mergeBaseSha: row.merge_base_sha } : {}),
    mode: row.mode,
    ...(row.parent_sha ? { parentSha: row.parent_sha } : {}),
    projectId: row.project_id,
    ...(row.rewritten_to_sha ? { rewrittenToSha: row.rewritten_to_sha } : {})
  };
}

export function projectSettingsFromRow(row: ProjectSettingsRow): ProjectSettingsRecord {
  return {
    fileListCollapsed: row.file_list_collapsed === 1,
    fileListWidth: clampFileListWidth(row.file_list_width),
    projectId: row.project_id
  };
}

export function reviewMarkFromRow(row: ReviewMarkRow): ReviewMarkRecord {
  return {
    path: row.path,
    ...(row.previous_path ? { previousPath: row.previous_path } : {}),
    ...(row.content_fingerprint ? { contentFingerprint: row.content_fingerprint } : {}),
    reviewedDiffHash: row.reviewed_diff_hash,
    reviewTargetId: row.review_target_id
  };
}

export function reviewCommentFromRow(row: ReviewCommentRow): ReviewCommentRecord {
  return {
    createdBy: parseFeedbackActor(row.created_by_json),
    lastEditedBy: parseFeedbackActor(row.last_edited_by_json),
    body: row.body,
    createdAt: row.created_at,
    diffHash: row.diff_hash,
    excerptJson: row.excerpt_json ?? null,
    id: row.id,
    lineEnd: row.line_end,
    lineStart: row.line_start,
    outdatedAt: row.outdated_at ?? null,
    path: row.path,
    ...(row.previous_path ? { previousPath: row.previous_path } : {}),
    projectId: row.project_id,
    reviewTargetId: row.review_target_id,
    side: row.side,
    updatedAt: row.updated_at
  };
}

export function reviewFileCommentFromRow(
  row: ReviewFileCommentRow
): ReviewFileCommentRecord {
  return {
    createdBy: parseFeedbackActor(row.created_by_json),
    lastEditedBy: parseFeedbackActor(row.last_edited_by_json),
    body: row.body,
    createdAt: row.created_at,
    diffHash: row.diff_hash,
    excerptJson: row.excerpt_json ?? null,
    id: row.id,
    outdatedAt: row.outdated_at ?? null,
    path: row.path,
    ...(row.previous_path ? { previousPath: row.previous_path } : {}),
    projectId: row.project_id,
    reviewTargetId: row.review_target_id,
    updatedAt: row.updated_at
  };
}

export function reviewNoteFromRow(row: ReviewNoteRow): ReviewNoteRecord {
  return {
    lastEditedBy: parseFeedbackActor(row.last_edited_by_json),
    body: row.body,
    bodySavedAt: row.body_saved_at ?? null,
    createdAt: row.created_at,
    ...(row.dismissed_at ? { dismissedAt: row.dismissed_at } : {}),
    excerptJson: row.excerpt_json ?? null,
    projectId: row.project_id,
    scopeId: row.scope_id,
    updatedAt: row.updated_at
  };
}

export function parseFeedbackActor(json: null | string | undefined): FeedbackActor {
  if (!json) return { kind: "human" };
  try {
    const value: unknown = JSON.parse(json);
    if (
      typeof value === "object" &&
      value !== null &&
      "kind" in value &&
      value.kind === "agent" &&
      "name" in value &&
      typeof value.name === "string" &&
      value.name.trim().length > 0 &&
      "runId" in value &&
      typeof value.runId === "string" &&
      value.runId.trim().length > 0
    ) {
      return { kind: "agent", name: value.name, runId: value.runId };
    }
  } catch {
    // Invalid legacy metadata must not prevent reading feedback.
  }
  return { kind: "human" };
}
