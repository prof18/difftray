import { commentAttributionLabel } from "./feedback-attribution.js";
import { useEffect, useRef } from "react";
import type { DiffLineAnnotation } from "@pierre/diffs";
import { MessageSquare, Pencil, Save, Trash2 } from "lucide-react";

import styles from "./review-comment-annotation.module.css";
import {
  formatReviewCommentLocation,
  type ReviewCommentAnnotationMetadata
} from "./review-comments.js";

export function ReviewCommentAnnotation({
  annotation,
  editingBody,
  onCancelDraft,
  onDeleteComment,
  onDraftBodyChange,
  onEditingBodyChange,
  onSaveDraft,
  onUpdateComment,
  saving,
  showSaving
}: {
  readonly annotation: DiffLineAnnotation<ReviewCommentAnnotationMetadata>;
  /** The unsaved text of a saved comment being edited. */
  readonly editingBody: string | undefined;
  readonly onCancelDraft: () => void;
  readonly onDeleteComment: (commentId: string) => void;
  readonly onDraftBodyChange: (body: string) => void;
  readonly onEditingBodyChange: (commentId: string, body: string | undefined) => void;
  readonly onSaveDraft: () => Promise<boolean>;
  readonly onUpdateComment: (commentId: string, body: string) => Promise<boolean>;
  readonly saving: boolean;
  readonly showSaving: boolean;
}): React.JSX.Element {
  const { metadata } = annotation;
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isDraft = metadata.kind === "draft";
  const body =
    metadata.kind === "draft"
      ? metadata.draft.body
      : (editingBody ?? metadata.comment.body);

  function saveComment(): void {
    if (saving || body.trim().length === 0) {
      return;
    }

    if (metadata.kind === "draft") {
      void onSaveDraft();
      return;
    }

    void onUpdateComment(metadata.comment.id, body).then((saved) => {
      if (saved) {
        onEditingBodyChange(metadata.comment.id, undefined);
      }
    });
  }

  useEffect(() => {
    if (isDraft || editingBody !== undefined) {
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    }
  }, [editingBody, isDraft]);

  if (metadata.kind === "draft" || editingBody !== undefined) {
    return (
      <div className={styles.reviewCommentCard} data-draft={isDraft}>
        <div className={styles.reviewCommentHeader}>
          <span>
            <MessageSquare size={13} strokeWidth={1.4} aria-hidden />
            {formatReviewCommentLocation(annotation)}
          </span>
        </div>
        <textarea
          aria-label="Review comment"
          className={styles.reviewCommentTextarea}
          disabled={saving}
          onChange={(event) => {
            if (metadata.kind === "draft") {
              onDraftBodyChange(event.target.value);
            } else {
              onEditingBodyChange(metadata.comment.id, event.target.value);
            }
          }}
          onKeyDown={(event) => {
            if (
              event.nativeEvent.isComposing ||
              event.key !== "Enter" ||
              (!event.metaKey && !event.ctrlKey)
            ) {
              return;
            }

            event.preventDefault();
            saveComment();
          }}
          ref={textareaRef}
          rows={3}
          value={body}
        />
        <div className={styles.reviewCommentActions}>
          <button
            className={styles.secondaryButton}
            disabled={saving}
            onClick={() => {
              if (metadata.kind === "draft") {
                onCancelDraft();
              } else {
                onEditingBodyChange(metadata.comment.id, undefined);
              }
            }}
            type="button"
          >
            Cancel
          </button>
          <button
            className={styles.primaryButton}
            disabled={saving || body.trim().length === 0}
            onClick={saveComment}
            type="button"
          >
            {showSaving ? (
              <span className={styles.loadingMiniMark} aria-hidden />
            ) : (
              <Save size={13} strokeWidth={1.4} aria-hidden />
            )}
            {showSaving ? "Saving" : "Save"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.reviewCommentCard}>
      <div className={styles.reviewCommentHeader}>
        <span>
          <MessageSquare size={13} strokeWidth={1.4} aria-hidden />
          {formatReviewCommentLocation(annotation)}
        </span>
        <div className={styles.reviewCommentIconActions}>
          <button
            aria-label="Edit review comment"
            className={styles.iconButton}
            onClick={() => {
              onEditingBodyChange(metadata.comment.id, metadata.comment.body);
            }}
            title="Edit comment"
            type="button"
          >
            <Pencil size={13} strokeWidth={1.4} aria-hidden />
          </button>
          <button
            aria-label="Delete review comment"
            className={styles.iconButton}
            onClick={() => {
              onDeleteComment(metadata.comment.id);
            }}
            title="Delete comment"
            type="button"
          >
            <Trash2 size={13} strokeWidth={1.4} aria-hidden />
          </button>
        </div>
      </div>
      {commentAttributionLabel(metadata.comment) ? (
        <div className={styles.attribution}>
          {commentAttributionLabel(metadata.comment)}
        </div>
      ) : null}
      <p className={styles.reviewCommentBody}>{metadata.comment.body}</p>
    </div>
  );
}
