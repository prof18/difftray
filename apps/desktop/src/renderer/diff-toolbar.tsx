import {
  AlertTriangle,
  Check,
  ClipboardList,
  Code,
  ExternalLink,
  Eye,
  GitBranch,
  MessageSquare,
  MessageSquarePlus
} from "lucide-react";

import styles from "./diff-toolbar.module.css";
import { fileCommentDisabledTitle, type SinceReviewView } from "./since-review.js";
import { type DiffSideFocus } from "./diffs-renderer.js";
import { ChangeTypeTile, ReviewStateGlyph } from "./file-state.js";
import type { DiffViewMode } from "./rendered-view-state.js";
import { classList, reviewState, splitPath, type DiffMode } from "./review-view-model.js";

export function DiffToolbar({
  commentCount,
  copyDisabled,
  copyPending,
  diffMode,
  diffSideFocus,
  disabled,
  file,
  onCopyCommentsReport,
  onDiffSideFocusChange,
  onOpenEditor,
  onSinceReviewViewChange,
  onStartFileComment,
  onToggleReviewed,
  onToggleViewMode,
  refName,
  renderedViewAvailable,
  reportCommentCount,
  sinceReviewView,
  viewMode
}: {
  readonly commentCount: number;
  readonly copyDisabled: boolean;
  readonly copyPending: boolean;
  readonly diffMode: DiffMode;
  readonly diffSideFocus: DiffSideFocus;
  readonly disabled: boolean;
  readonly file: ReviewFileView;
  readonly onCopyCommentsReport: () => void;
  readonly onDiffSideFocusChange: (sideFocus: DiffSideFocus) => void;
  readonly onOpenEditor: () => void;
  readonly onSinceReviewViewChange?: (view: SinceReviewView) => void;
  readonly onStartFileComment: () => void;
  readonly onToggleReviewed: () => void;
  readonly onToggleViewMode: () => void;
  readonly refName: string;
  readonly renderedViewAvailable: boolean;
  readonly reportCommentCount: number;
  readonly sinceReviewView?: SinceReviewView;
  readonly viewMode: DiffViewMode;
}): React.JSX.Element {
  const parts = splitPath(file.path);
  const canFocusSides = file.status !== "added" && file.status !== "deleted";
  const showSideFocusControls =
    diffMode === "split" && canFocusSides && viewMode !== "rendered";
  return (
    <div className={styles.diffToolbar}>
      <div className={styles.diffTitleBlock}>
        <div className={styles.diffFileTitle}>
          <ChangeTypeTile status={file.status} />
          <ReviewStateGlyph state={reviewState(file)} />
          <span className={styles.diffPath}>
            {parts.dirname ? (
              <span className={styles.diffDir}>{parts.dirname}/</span>
            ) : null}
            <span className={styles.diffFileName}>{parts.filename}</span>
          </span>
          {file.invalidated ? (
            <span className={styles.diffChangedPill}>
              <AlertTriangle size={12} strokeWidth={1.4} aria-hidden />
              Changed after review
            </span>
          ) : null}
        </div>
        <div className={styles.diffMeta}>
          <GitBranch size={13} strokeWidth={1.4} aria-hidden />
          <span>{refName}</span>
          {file.additions + file.deletions > 0 ? (
            <>
              <span>·</span>
              <span className={styles.addText}>+{file.additions}</span>
              <span className={styles.delText}>-{file.deletions}</span>
            </>
          ) : null}
          {commentCount > 0 ? (
            <>
              <span>·</span>
              <span className={styles.commentMeta}>
                <MessageSquare size={12} strokeWidth={1.4} aria-hidden />
                {commentCount}
              </span>
            </>
          ) : null}
        </div>
      </div>
      <div className={styles.diffActions}>
        {sinceReviewView ? (
          <>
            <div
              className={styles.diffSideSegmented}
              role="group"
              aria-label="Changes shown"
            >
              <button
                aria-label="Full diff"
                data-active={sinceReviewView === "full"}
                disabled={disabled}
                onClick={() => {
                  onSinceReviewViewChange?.("full");
                }}
                type="button"
              >
                <span className={styles.sinceLabelLong}>Full diff</span>
                <span className={styles.sinceLabelShort}>Full</span>
              </button>
              <button
                aria-label="Since review"
                data-active={sinceReviewView === "since"}
                disabled={disabled}
                onClick={() => {
                  onSinceReviewViewChange?.("since");
                }}
                type="button"
              >
                <span className={styles.sinceLabelLong}>Since review</span>
                <span className={styles.sinceLabelShort}>Since</span>
              </button>
            </div>
            <span className={classList(styles.verticalDivider, styles.sinceDivider)} />
          </>
        ) : null}
        {showSideFocusControls ? (
          <>
            <div
              className={styles.diffSideSegmented}
              role="group"
              aria-label="Diff side focus"
            >
              <button
                aria-label="Show old version"
                data-active={diffSideFocus === "old"}
                disabled={disabled || !canFocusSides}
                onClick={() => {
                  onDiffSideFocusChange("old");
                }}
                title="Show old version"
                type="button"
              >
                <span>Old</span>
              </button>
              <button
                aria-label="Show both diff sides"
                data-active={diffSideFocus === "both"}
                disabled={disabled}
                onClick={() => {
                  onDiffSideFocusChange("both");
                }}
                title="Show both sides"
                type="button"
              >
                <span>Both</span>
              </button>
              <button
                aria-label="Show new version"
                data-active={diffSideFocus === "new"}
                disabled={disabled || !canFocusSides}
                onClick={() => {
                  onDiffSideFocusChange("new");
                }}
                title="Show new version"
                type="button"
              >
                <span>New</span>
              </button>
            </div>
            <span className={styles.verticalDivider} />
          </>
        ) : null}
        <button
          aria-label="Comment on file"
          className={styles.iconButton}
          disabled={copyDisabled || sinceReviewView === "since"}
          onClick={onStartFileComment}
          title={
            sinceReviewView === "since"
              ? fileCommentDisabledTitle
              : "Comment on the whole file"
          }
          type="button"
        >
          <MessageSquarePlus size={14} strokeWidth={1.4} aria-hidden />
        </button>
        {reportCommentCount > 0 ? (
          <button
            aria-busy={copyPending}
            aria-label={copyPending ? "Generating comments message" : "Copy for agent"}
            className={classList(styles.secondaryButton, styles.reportButton)}
            disabled={copyDisabled}
            onClick={onCopyCommentsReport}
            title={
              copyPending
                ? "Generating comments message"
                : "Copy all comments as an agent-ready report"
            }
            type="button"
          >
            {copyPending ? (
              <span className={styles.reportButtonSpinner} aria-hidden />
            ) : (
              <ClipboardList size={14} strokeWidth={1.4} aria-hidden />
            )}
            <span className={styles.reportButtonLabel}>
              {copyPending ? "Generating message" : "Copy for agent"}
            </span>
            {copyPending ? null : (
              <span className={styles.reportButtonCount} aria-hidden>
                {reportCommentCount}
              </span>
            )}
          </button>
        ) : null}
        {renderedViewAvailable ? (
          <button
            aria-label={viewMode === "rendered" ? "Show diff" : "Show rendered view"}
            aria-pressed={viewMode === "rendered"}
            className={styles.iconButton}
            disabled={disabled}
            onClick={onToggleViewMode}
            title={
              viewMode === "rendered"
                ? "Show diff"
                : "Show rendered view (static: no scripts or linked files)"
            }
            type="button"
          >
            {viewMode === "rendered" ? (
              <Code size={14} strokeWidth={1.4} aria-hidden />
            ) : (
              <Eye size={14} strokeWidth={1.4} aria-hidden />
            )}
          </button>
        ) : null}
        <button
          aria-label="Open selected file in editor"
          className={styles.iconButton}
          disabled={disabled}
          onClick={onOpenEditor}
          title="Open in editor"
          type="button"
        >
          <ExternalLink size={14} strokeWidth={1.4} aria-hidden />
        </button>
        <span className={styles.verticalDivider} />
        <button
          aria-label={file.reviewed ? "Unmark reviewed" : "Mark reviewed"}
          className={styles.primaryButton}
          data-reviewed={file.reviewed}
          disabled={disabled}
          onClick={onToggleReviewed}
          type="button"
        >
          <Check size={14} strokeWidth={1.4} aria-hidden />
          <span className={styles.reviewButtonLabel}>
            {file.reviewed ? "Unmark reviewed" : "Mark reviewed"}
          </span>
          <kbd>R</kbd>
        </button>
      </div>
    </div>
  );
}

export function DiffLoadingState({
  filePath,
  status
}: {
  readonly filePath: string;
  readonly status: "deferred" | "idle" | "loading";
}): React.JSX.Element {
  if (status === "deferred") {
    return <div className={styles.diffPreparingState} aria-hidden="true" />;
  }

  return (
    <div className={styles.diffPreparingState} role="status" aria-live="polite">
      {status === "loading" ? (
        <span className={styles.loadingMiniMark} aria-hidden />
      ) : null}
      <span>{status === "loading" ? "Loading diff" : "Diff not loaded"}</span>
      <span className={styles.diffPreparingPath}>{filePath}</span>
    </div>
  );
}
