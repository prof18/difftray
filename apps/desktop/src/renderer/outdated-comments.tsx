import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FileText,
  MessageSquare,
  MessageSquareDashed,
  Trash2
} from "lucide-react";

import { commentAttributionLabel } from "./feedback-attribution.js";
import styles from "./outdated-comments.module.css";
import { formatReviewCommentLocation } from "./review-comments.js";

export const OUTDATED_GROUP_LABEL = "Outdated";

export type OutdatedCommentKind = "comment" | "file_comment";

export type OutdatedCommentsProps = {
  readonly comments: readonly ReviewCommentView[];
  readonly fileComments: readonly ReviewFileCommentView[];
  readonly onDelete: (kind: OutdatedCommentKind, id: string) => void;
};

/** Comments whose code changed, collapsed, with their stored excerpts. */
export function OutdatedComments({
  comments,
  fileComments,
  onDelete
}: OutdatedCommentsProps): React.JSX.Element | null {
  const [expanded, setExpanded] = useState(false);
  const count = comments.length + fileComments.length;

  if (count === 0) {
    return null;
  }

  const Chevron = expanded ? ChevronDown : ChevronRight;

  return (
    <div className={styles.group} aria-label="Outdated comments" role="group">
      <button
        aria-expanded={expanded}
        className={styles.toggle}
        onClick={() => {
          setExpanded((value) => !value);
        }}
        type="button"
      >
        <Chevron size={13} strokeWidth={1.4} aria-hidden />
        <MessageSquareDashed size={13} strokeWidth={1.4} aria-hidden />
        {`${OUTDATED_GROUP_LABEL} (${String(count)})`}
      </button>
      {expanded ? (
        <>
          {fileComments.map((comment) => (
            <OutdatedCard
              attribution={commentAttributionLabel(comment)}
              body={comment.body}
              excerpt={comment.outdated?.patch ?? []}
              icon={<FileText size={13} strokeWidth={1.4} aria-hidden />}
              key={comment.id}
              location="Whole file"
              onDelete={() => {
                onDelete("file_comment", comment.id);
              }}
            />
          ))}
          {comments.map((comment) => (
            <OutdatedCard
              attribution={commentAttributionLabel(comment)}
              body={comment.body}
              excerpt={lineExcerpt(comment.outdated?.excerpt ?? [])}
              icon={<MessageSquare size={13} strokeWidth={1.4} aria-hidden />}
              key={comment.id}
              location={formatReviewCommentLocation({
                lineNumber: comment.lineEnd,
                metadata: { comment, kind: "comment" },
                side: comment.side
              })}
              onDelete={() => {
                onDelete("comment", comment.id);
              }}
            />
          ))}
        </>
      ) : null}
    </div>
  );
}

function OutdatedCard({
  attribution,
  body,
  excerpt,
  icon,
  location,
  onDelete
}: {
  readonly attribution: string | undefined;
  readonly body: string;
  readonly excerpt: readonly string[];
  readonly icon: React.JSX.Element;
  readonly location: string;
  readonly onDelete: () => void;
}): React.JSX.Element {
  return (
    <div className={styles.card}>
      <div className={styles.header}>
        <span>
          {icon}
          {location}
        </span>
        <div className={styles.iconActions}>
          <button
            aria-label="Delete outdated comment"
            className={styles.iconButton}
            onClick={onDelete}
            title="Delete comment"
            type="button"
          >
            <Trash2 size={13} strokeWidth={1.4} aria-hidden />
          </button>
        </div>
      </div>
      {attribution ? <div className={styles.attribution}>{attribution}</div> : null}
      <p className={styles.body}>{body}</p>
      {excerpt.length > 0 ? (
        <pre className={styles.excerpt}>{excerpt.join("\n")}</pre>
      ) : null}
    </div>
  );
}

/** The stored lines as the prompt prints them: `>` marks the commented lines. */
function lineExcerpt(
  lines: NonNullable<ReviewCommentView["outdated"]>["excerpt"]
): readonly string[] {
  const width = Math.max(0, ...lines.map((line) => String(line.lineNumber).length));
  return lines.map(
    (line) =>
      `${line.kind === "commented" ? ">" : " "} ${String(line.lineNumber).padStart(width, " ")} ${line.text}`
  );
}
