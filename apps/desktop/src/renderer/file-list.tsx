import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";
import {
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  ExternalLink,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  MessageSquare,
  MessageSquareDashed,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  X
} from "lucide-react";
import {
  Content as TooltipContent,
  Portal as TooltipPortal,
  Provider as TooltipProvider,
  Root as TooltipRoot,
  Trigger as TooltipTrigger
} from "@radix-ui/react-tooltip";

import styles from "./file-list.module.css";
import { ContextMenu } from "./context-menu.js";
import type { ReviewFilter } from "./file-list-filter.js";
import { ChangeTypeTile, ReviewStateGlyph, reviewStateLabel } from "./file-state.js";
import {
  fileListRowHeight,
  fileListVisibleWindow,
  nextFileListScrollTopForSelection
} from "./file-list-virtualization.js";
import type { CommentCounts } from "./review-comments.js";
import {
  classList,
  fileListHeaderMetrics,
  middleTruncationParts,
  reviewState,
  splitPath,
  type ReviewDiffTargetMode
} from "./review-view-model.js";

export function FileListHeader({
  attentionCount,
  baseRefDraft,
  branchRefs,
  commitRefDraft,
  disabled,
  files,
  onBaseRefDraftChange,
  onCommitRefDraftChange,
  onCollapse,
  onUseBranchDiff,
  onUseCommitDiff,
  onUseWorkingTreeDiff,
  onRefresh,
  progress,
  recentCommits,
  reviewTarget
}: {
  readonly attentionCount: number;
  readonly baseRefDraft: string;
  readonly branchRefs: readonly string[];
  readonly commitRefDraft: string;
  readonly disabled: boolean;
  readonly files: readonly ReviewFileView[];
  readonly onBaseRefDraftChange: (baseRefName: string) => void;
  readonly onCommitRefDraftChange: (commitRef: string) => void;
  readonly onCollapse: () => void;
  readonly onUseBranchDiff: (baseRefName: string) => void;
  readonly onUseCommitDiff: (commitRef: string) => void;
  readonly onUseWorkingTreeDiff: () => void;
  readonly onRefresh: () => void;
  readonly progress: ReviewWorkspaceView["progress"];
  readonly recentCommits: readonly RecentCommitView[];
  readonly reviewTarget: ReviewWorkspaceView["reviewTarget"];
}): React.JSX.Element {
  const fileProgress = fileListHeaderMetrics({ attentionCount, files });

  return (
    <div className={styles.fileHeader}>
      <div className={styles.fileHeaderTop}>
        <div className={styles.changedCount}>
          <span>{files.length}</span> changed
        </div>
        <div className={styles.headerActions}>
          <button
            aria-label="Refresh project"
            className={styles.iconButton}
            onClick={onRefresh}
            title="Refresh"
            type="button"
          >
            <RefreshCw size={14} strokeWidth={1.4} aria-hidden />
          </button>
          <button
            aria-label="Hide file list"
            className={styles.iconButton}
            onClick={onCollapse}
            title="Hide file list"
            type="button"
          >
            <PanelLeftClose size={14} strokeWidth={1.4} aria-hidden />
          </button>
        </div>
      </div>
      <DiffTargetControl
        baseRefDraft={baseRefDraft}
        branchRefs={branchRefs}
        commitRefDraft={commitRefDraft}
        disabled={disabled}
        mode={reviewTarget.kind}
        onBaseRefDraftChange={onBaseRefDraftChange}
        onCommitRefDraftChange={onCommitRefDraftChange}
        onUseBranchDiff={onUseBranchDiff}
        onUseCommitDiff={onUseCommitDiff}
        onUseWorkingTreeDiff={onUseWorkingTreeDiff}
        recentCommits={recentCommits}
        reviewTarget={reviewTarget}
      />
      <div className={styles.progressTrack}>
        <span
          className={styles.progressReviewed}
          style={{
            flexGrow: fileProgress.reviewedCount,
            width: `${String(fileProgress.reviewedPercent)}%`
          }}
        />
        <span
          className={styles.progressAttention}
          style={{
            flexGrow: fileProgress.attentionCount,
            width: `${String(fileProgress.attentionPercent)}%`
          }}
        />
        <span
          className={styles.progressPending}
          style={{
            flexGrow: fileProgress.pendingCount,
            width: `${String(fileProgress.pendingPercent)}%`
          }}
        />
      </div>
      <div className={styles.progressLabel} data-testid="file-list-progress">
        <span className={styles.progressCount}>
          <span>{progress.reviewedVisibleFiles}</span> of{" "}
          <span>{progress.totalVisibleReviewableFiles}</span> reviewed
        </span>
        {attentionCount > 0 ? (
          <span className={styles.needAttention}>
            <span className={styles.attentionPulse} aria-hidden />
            <span>{attentionCount}</span> {attentionCount === 1 ? "needs" : "need"}{" "}
            attention
          </span>
        ) : null}
      </div>
    </div>
  );
}

type DiffTargetPickerMode = "branch" | "changes" | "commit";

export function DiffTargetControl({
  baseRefDraft,
  branchRefs,
  commitRefDraft,
  disabled,
  initialOpen = false,
  mode,
  onBaseRefDraftChange,
  onCommitRefDraftChange,
  onUseBranchDiff,
  onUseCommitDiff,
  onUseWorkingTreeDiff,
  recentCommits,
  reviewTarget
}: {
  readonly baseRefDraft: string;
  readonly branchRefs: readonly string[];
  readonly commitRefDraft: string;
  readonly disabled: boolean;
  readonly initialOpen?: boolean;
  readonly mode: ReviewDiffTargetMode;
  readonly onBaseRefDraftChange: (baseRefName: string) => void;
  readonly onCommitRefDraftChange: (commitRef: string) => void;
  readonly onUseBranchDiff: (baseRefName: string) => void;
  readonly onUseCommitDiff: (commitRef: string) => void;
  readonly onUseWorkingTreeDiff: () => void;
  readonly recentCommits: readonly RecentCommitView[];
  readonly reviewTarget: ReviewWorkspaceView["reviewTarget"];
}): React.JSX.Element {
  const pickerId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(initialOpen);
  const [activeMode, setActiveMode] = useState<DiffTargetPickerMode>(
    pickerModeForReviewMode(mode)
  );
  const [query, setQuery] = useState("");
  const [triggerTooltipOpen, setTriggerTooltipOpen] = useState(false);
  const selectBranchRefs = [
    ...new Set([...(baseRefDraft.length > 0 ? [baseRefDraft] : []), ...branchRefs])
  ];
  const selectCommits = selectedCommitOptions(recentCommits, reviewTarget);
  const filteredBranchRefs = useMemo(
    () => filterTextOptions(selectBranchRefs, query),
    [query, selectBranchRefs]
  );
  const filteredCommits = useMemo(
    () => filterCommitOptions(selectCommits, query),
    [query, selectCommits]
  );
  const hasReset = mode === "branch" || mode === "commit";
  const triggerLabel = diffTargetTriggerLabel({
    baseRefDraft,
    commitRefDraft,
    mode,
    reviewTarget
  });
  const triggerTooltip =
    mode === "commit" &&
    reviewTarget.commitShortSha !== undefined &&
    triggerLabel === reviewTarget.commitSubject?.trim()
      ? `${reviewTarget.commitShortSha} ${triggerLabel}`
      : triggerLabel;

  useEffect(() => {
    if (disabled) {
      setOpen(false);
    }
  }, [disabled]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function closeOnOutsidePointer(event: PointerEvent): void {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) {
        setOpen(false);
      }
    }

    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);

    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  function openPicker(): void {
    if (disabled) {
      return;
    }

    setActiveMode(pickerModeForReviewMode(mode));
    setQuery("");
    setOpen((isOpen) => !isOpen);
  }

  function selectMode(nextMode: DiffTargetPickerMode): void {
    setActiveMode(nextMode);
    setQuery("");
  }

  function selectWorkingTree(): void {
    setOpen(false);

    if (mode !== "working_tree") {
      onUseWorkingTreeDiff();
    }
  }

  function selectBranch(branchRef: string): void {
    setOpen(false);
    onBaseRefDraftChange(branchRef);
    onUseBranchDiff(branchRef);
  }

  function selectCommit(commitRef: string): void {
    const trimmedCommitRef = commitRef.trim();

    if (trimmedCommitRef.length === 0) {
      return;
    }

    setOpen(false);
    onCommitRefDraftChange(trimmedCommitRef);
    onUseCommitDiff(trimmedCommitRef);
  }

  function submitCommitRef(event: { preventDefault: () => void }): void {
    event.preventDefault();
    selectCommit(query.length > 0 ? query : commitRefDraft);
  }

  return (
    <div
      ref={rootRef}
      className={classList(
        styles.diffTargetControl,
        hasReset ? styles.diffTargetControlWithReset : undefined
      )}
    >
      <span className={styles.diffTargetLabel}>
        {mode === "commit" ? (
          <GitCommitHorizontal size={13} strokeWidth={1.4} aria-hidden />
        ) : (
          <GitBranch size={13} strokeWidth={1.4} aria-hidden />
        )}
        {mode === "commit" ? "Commit" : "Against"}
      </span>
      <TooltipProvider delayDuration={150} disableHoverableContent>
        <TooltipRoot
          onOpenChange={setTriggerTooltipOpen}
          open={triggerTooltipOpen && !open}
        >
          <TooltipTrigger asChild>
            <button
              aria-label="Choose diff target"
              aria-controls={open ? pickerId : undefined}
              aria-expanded={open}
              aria-haspopup="dialog"
              className={styles.diffTargetTrigger}
              disabled={disabled}
              onClick={openPicker}
              type="button"
            >
              <span>{triggerLabel}</span>
              <ChevronDown size={13} strokeWidth={1.4} aria-hidden />
            </button>
          </TooltipTrigger>
          <TooltipPortal>
            <TooltipContent
              className={styles.diffTargetCommitTooltip}
              collisionPadding={8}
              side="bottom"
              sideOffset={6}
            >
              {triggerTooltip}
            </TooltipContent>
          </TooltipPortal>
        </TooltipRoot>
      </TooltipProvider>
      {hasReset ? (
        <button
          aria-label="Reset to Git changes"
          className={styles.iconButton}
          disabled={disabled}
          onClick={onUseWorkingTreeDiff}
          title="Reset to Git changes"
          type="button"
        >
          <X size={14} strokeWidth={1.4} aria-hidden />
        </button>
      ) : null}
      {open ? (
        <div
          aria-label="Diff target"
          className={styles.diffTargetPopover}
          id={pickerId}
          role="dialog"
        >
          <div
            aria-label="Diff target type"
            className={styles.diffTargetTabs}
            role="tablist"
          >
            <button
              aria-selected={activeMode === "changes"}
              className={styles.diffTargetTab}
              onClick={selectWorkingTree}
              role="tab"
              type="button"
            >
              Git changes
            </button>
            <button
              aria-selected={activeMode === "branch"}
              className={styles.diffTargetTab}
              onClick={() => {
                selectMode("branch");
              }}
              role="tab"
              type="button"
            >
              Branch
            </button>
            <button
              aria-selected={activeMode === "commit"}
              className={styles.diffTargetTab}
              onClick={() => {
                selectMode("commit");
              }}
              role="tab"
              type="button"
            >
              Commit
            </button>
          </div>
          {activeMode === "branch" ? (
            <div className={styles.diffTargetPanel}>
              <input
                aria-label="Search branches"
                className={styles.diffTargetSearch}
                onChange={(event) => {
                  setQuery(event.target.value);
                }}
                placeholder="Search branches"
                type="search"
                value={query}
              />
              <div
                aria-label="Branches"
                className={styles.diffTargetOptions}
                role="listbox"
              >
                {filteredBranchRefs.map((branchRef) => (
                  <button
                    className={styles.diffTargetOption}
                    data-active={mode === "branch" && branchRef === baseRefDraft}
                    key={branchRef}
                    onClick={() => {
                      selectBranch(branchRef);
                    }}
                    role="option"
                    type="button"
                  >
                    <span className={styles.diffTargetOptionIcon}>
                      {mode === "branch" && branchRef === baseRefDraft ? (
                        <Check size={13} strokeWidth={1.4} aria-hidden />
                      ) : null}
                    </span>
                    <span className={styles.diffTargetOptionMain}>{branchRef}</span>
                  </button>
                ))}
                {filteredBranchRefs.length === 0 ? (
                  <div className={styles.diffTargetEmpty}>No branches</div>
                ) : null}
              </div>
            </div>
          ) : null}
          {activeMode === "commit" ? (
            <div className={styles.diffTargetPanel}>
              <form className={styles.diffTargetCommitForm} onSubmit={submitCommitRef}>
                <input
                  aria-label="Commit SHA or ref"
                  className={styles.diffTargetSearch}
                  onChange={(event) => {
                    setQuery(event.target.value);
                  }}
                  placeholder="Paste SHA or search commits"
                  type="search"
                  value={query}
                />
                <button
                  className={styles.diffTargetUseButton}
                  disabled={
                    query.trim().length === 0 && commitRefDraft.trim().length === 0
                  }
                  type="submit"
                >
                  Use
                </button>
              </form>
              <TooltipProvider delayDuration={150} disableHoverableContent>
                <div
                  aria-label="Recent commits"
                  className={styles.diffTargetOptions}
                  role="listbox"
                >
                  {filteredCommits.map((commit) => (
                    <TooltipRoot key={commit.sha}>
                      <TooltipTrigger asChild aria-describedby={undefined}>
                        <button
                          className={styles.diffTargetOption}
                          data-active={mode === "commit" && commit.sha === commitRefDraft}
                          onClick={() => {
                            selectCommit(commit.sha);
                          }}
                          role="option"
                          type="button"
                        >
                          <span className={styles.diffTargetOptionIcon}>
                            {mode === "commit" && commit.sha === commitRefDraft ? (
                              <Check size={13} strokeWidth={1.4} aria-hidden />
                            ) : null}
                          </span>
                          <span className={styles.diffTargetCommitText}>
                            <span className={styles.diffTargetCommitSha}>
                              {commit.shortSha}
                            </span>
                            <span className={styles.diffTargetCommitSubject}>
                              {commit.subject}
                            </span>
                          </span>
                        </button>
                      </TooltipTrigger>
                      <TooltipPortal>
                        {/* The row's untruncated text is already its accessible name. */}
                        <TooltipContent
                          aria-hidden
                          className={styles.diffTargetCommitTooltip}
                          collisionPadding={8}
                          side="right"
                          sideOffset={8}
                        >
                          {commitOptionLabel(commit)}
                        </TooltipContent>
                      </TooltipPortal>
                    </TooltipRoot>
                  ))}
                  {filteredCommits.length === 0 ? (
                    <div className={styles.diffTargetEmpty}>No recent commits</div>
                  ) : null}
                </div>
              </TooltipProvider>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function selectedCommitOptions(
  recentCommits: readonly RecentCommitView[],
  reviewTarget: ReviewWorkspaceView["reviewTarget"]
): readonly RecentCommitView[] {
  if (reviewTarget.kind !== "commit" || !reviewTarget.commitSha) {
    return recentCommits;
  }

  if (recentCommits.some((commit) => commit.sha === reviewTarget.commitSha)) {
    return recentCommits;
  }

  return [
    {
      authoredAt: "",
      sha: reviewTarget.commitSha,
      shortSha: reviewTarget.commitShortSha ?? reviewTarget.commitSha.slice(0, 12),
      subject: `Selected: ${reviewTarget.commitSubject ?? "commit outside recent list"}`
    },
    ...recentCommits
  ];
}

export function commitOptionLabel(commit: RecentCommitView): string {
  return `${commit.shortSha} ${commit.subject}`.trim();
}

function pickerModeForReviewMode(mode: ReviewDiffTargetMode): DiffTargetPickerMode {
  return mode === "working_tree" ? "changes" : mode;
}

function diffTargetTriggerLabel({
  baseRefDraft,
  commitRefDraft,
  mode,
  reviewTarget
}: {
  readonly baseRefDraft: string;
  readonly commitRefDraft: string;
  readonly mode: ReviewDiffTargetMode;
  readonly reviewTarget: ReviewWorkspaceView["reviewTarget"];
}): string {
  if (mode === "branch") {
    return firstNonEmptyString(baseRefDraft, reviewTarget.baseRefName, "Branch");
  }

  if (mode === "commit") {
    return firstNonEmptyString(
      reviewTarget.commitSubject?.trim(),
      reviewTarget.commitShortSha,
      commitRefDraft.slice(0, 12),
      "Commit"
    );
  }

  return "Git changes";
}

function firstNonEmptyString(...values: readonly (string | undefined)[]): string {
  return values.find((value) => value !== undefined && value.length > 0) ?? "";
}

function filterTextOptions(options: readonly string[], query: string): readonly string[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (normalizedQuery.length === 0) {
    return options;
  }

  return options.filter((option) => option.toLowerCase().includes(normalizedQuery));
}

function filterCommitOptions(
  commits: readonly RecentCommitView[],
  query: string
): readonly RecentCommitView[] {
  const normalizedQuery = query.trim().toLowerCase();

  if (normalizedQuery.length === 0) {
    return commits;
  }

  return commits.filter((commit) =>
    [commit.sha, commit.shortSha, commit.subject]
      .join(" ")
      .toLowerCase()
      .includes(normalizedQuery)
  );
}

export function FileFilterField({
  filtering,
  inputRef,
  matchCount,
  onQueryChange,
  onReviewChange,
  onSubmit,
  query,
  review,
  totalCount
}: {
  /** True while the text or the review state narrows the list. */
  readonly filtering: boolean;
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly matchCount: number;
  readonly onQueryChange: (query: string) => void;
  readonly onReviewChange: (review: ReviewFilter) => void;
  readonly onSubmit: () => void;
  readonly query: string;
  readonly review: ReviewFilter;
  readonly totalCount: number;
}): React.JSX.Element {
  return (
    <div className={styles.fileFilter} data-filtering={filtering}>
      <Search className={styles.fileFilterIcon} size={14} strokeWidth={1.4} aria-hidden />
      <input
        aria-label="Filter files"
        className={styles.fileFilterInput}
        onChange={(event) => {
          onQueryChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();

            if (query.length > 0) {
              onQueryChange("");
            } else {
              event.currentTarget.blur();
            }
          } else if (event.key === "Enter") {
            event.preventDefault();
            onSubmit();
          }
        }}
        placeholder="Filter files"
        ref={inputRef}
        spellCheck={false}
        title="Filter files (⌘F)"
        type="text"
        value={query}
      />
      {filtering ? (
        <>
          <span className={styles.fileFilterCount} aria-live="polite">
            <span>{matchCount}</span> of {totalCount}
          </span>
          {query.length > 0 ? (
            <button
              aria-label="Clear text filter"
              className={styles.fileFilterClear}
              onClick={() => {
                onQueryChange("");
                inputRef.current?.focus();
              }}
              title="Clear text filter"
              type="button"
            >
              <X size={14} strokeWidth={1.4} aria-hidden />
            </button>
          ) : null}
        </>
      ) : (
        <kbd className={styles.fileFilterShortcut} aria-hidden>
          ⌘F
        </kbd>
      )}
      <div
        aria-label="Review state filter"
        className={styles.fileFilterReview}
        role="group"
      >
        {reviewFilterToggles.map((toggle) => {
          const active = toggle.value === review;
          const Icon = toggle.value === "reviewed" ? CircleCheck : Circle;

          return (
            <button
              aria-label={toggle.label}
              aria-pressed={active}
              className={styles.fileFilterReviewToggle}
              data-active={active}
              data-review={toggle.value}
              key={toggle.value}
              onClick={(event) => {
                // Pressing the active toggle again shows every file.
                onReviewChange(active ? "all" : toggle.value);
                // A focused button would swallow the j/k file shortcuts, so a
                // pointer click hands focus back; keyboard activation keeps it.
                if (event.detail > 0) {
                  event.currentTarget.blur();
                }
              }}
              title={toggle.label}
              type="button"
            >
              <Icon size={14} strokeWidth={1.4} aria-hidden />
              {active ? (
                <span aria-hidden className={styles.fileFilterReviewWord}>
                  {toggle.activeLabel}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// The active toggle names its state, so the narrowed list reads without a hover.
const reviewFilterToggles: readonly {
  readonly activeLabel: string;
  readonly label: string;
  readonly value: Exclude<ReviewFilter, "all">;
}[] = [
  { activeLabel: "Unreviewed", label: "Show unreviewed files only", value: "unreviewed" },
  { activeLabel: "Reviewed", label: "Show reviewed files only", value: "reviewed" }
];

export function FileFilterEmpty({
  onClear,
  query,
  review
}: {
  readonly onClear: () => void;
  readonly query: string;
  readonly review: ReviewFilter;
}): React.JSX.Element {
  return (
    <div className={styles.fileFilterEmpty}>
      <span>{fileFilterEmptyMessage(query.trim(), review)}</span>
      <button className={styles.fileFilterEmptyButton} onClick={onClear} type="button">
        Clear filter
      </button>
    </div>
  );
}

function fileFilterEmptyMessage(query: string, review: ReviewFilter): string {
  const files = review === "all" ? "files" : `${review} files`;

  return query.length > 0 ? `No ${files} match “${query}”` : `No ${files}`;
}

export function CollapsedRail({
  disabled = false,
  files,
  onExpand,
  onSelect,
  progress,
  selectedPath
}: {
  readonly disabled?: boolean;
  readonly files: readonly ReviewFileView[];
  readonly onExpand: () => void;
  readonly onSelect: (path: string) => void;
  readonly progress: ReviewWorkspaceView["progress"];
  readonly selectedPath: string | undefined;
}): React.JSX.Element {
  return (
    <aside
      className={styles.collapsedRail}
      aria-disabled={disabled}
      aria-label="Collapsed file list"
    >
      <button
        aria-label="Show file list"
        className={styles.railButton}
        onClick={onExpand}
        title="Show file list"
        type="button"
      >
        <PanelLeftOpen size={14} strokeWidth={1.4} aria-hidden />
      </button>
      <div className={styles.railDivider} />
      {/* One mark per file: it opens the file, and the open file is ringed. */}
      <div className={styles.railDots}>
        {files.map((file) => {
          const state = reviewState(file);
          return (
            <button
              aria-current={file.path === selectedPath ? true : undefined}
              aria-label={`${file.path}, ${reviewStateLabel(state)}`}
              className={styles.railFile}
              data-selected={file.path === selectedPath}
              disabled={disabled}
              key={file.path}
              onClick={() => {
                onSelect(file.path);
              }}
              title={file.path}
              type="button"
            >
              <span className={styles.statusDot} data-state={state} />
            </button>
          );
        })}
      </div>
      <div className={styles.railReviewLabel}>
        {progress.reviewedVisibleFiles} / {progress.totalVisibleReviewableFiles} reviewed
      </div>
    </aside>
  );
}

export function FileList({
  commentCountByPath,
  files,
  onOpenInEditor,
  onSelect,
  onShowInFinder,
  projectId,
  selectedPath
}: {
  readonly commentCountByPath: ReadonlyMap<string, CommentCounts>;
  readonly files: readonly ReviewFileView[];
  readonly onOpenInEditor: (path: string) => void;
  readonly onSelect: (path: string) => void;
  readonly onShowInFinder: (path: string) => void;
  readonly projectId: string;
  readonly selectedPath: string | undefined;
}): React.JSX.Element {
  const listRef = useRef<HTMLDivElement>(null);
  const contextMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const contextSelectedPathRef = useRef<string | undefined>(undefined);
  const currentSelectedPathRef = useRef(selectedPath);
  const shouldMoveFileListFocusRef = useRef(false);
  // The row that last held focus. A review state filter can remove that row
  // before the next file is selected, which leaves focus on the body.
  const focusedRowPathRef = useRef<string | undefined>(undefined);
  const [scrollTop, setScrollTop] = useState(0);
  const [contextMenu, setContextMenu] = useState<{
    readonly disabled: boolean;
    readonly filePath: string;
    readonly left: number;
    readonly top: number;
  }>();
  const [viewportHeight, setViewportHeight] = useState(0);
  const dismissContextMenu = useCallback(() => {
    setContextMenu(undefined);
    contextMenuTriggerRef.current = null;
  }, []);
  const closeContextMenu = useCallback(() => {
    setContextMenu(undefined);

    const trigger = contextMenuTriggerRef.current;
    contextMenuTriggerRef.current = null;

    if (trigger?.isConnected) {
      trigger.focus({ preventScroll: true });
    }
  }, []);
  const openContextMenu = useCallback(
    (file: ReviewFileView, event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      const invokedByKeyboard = event.clientX === 0 && event.clientY === 0;
      const triggerBounds = event.currentTarget.getBoundingClientRect();
      const invocationX = invokedByKeyboard ? triggerBounds.left + 12 : event.clientX;
      const invocationY = invokedByKeyboard ? triggerBounds.bottom : event.clientY;
      contextSelectedPathRef.current =
        currentSelectedPathRef.current === file.path ? undefined : file.path;
      onSelect(file.path);
      contextMenuTriggerRef.current = event.currentTarget;
      setContextMenu({
        disabled: file.status === "deleted",
        filePath: file.path,
        left: Math.max(8, Math.min(invocationX, window.innerWidth - 204)),
        top: Math.max(8, Math.min(invocationY, window.innerHeight - 84))
      });
    },
    [onSelect]
  );
  const selectedIndex = selectedPath
    ? files.findIndex((file) => file.path === selectedPath)
    : -1;
  const { endIndex, startIndex } = fileListVisibleWindow({
    fileCount: files.length,
    scrollTop,
    viewportHeight
  });
  const renderedFiles = files.slice(startIndex, endIndex);

  useLayoutEffect(() => {
    currentSelectedPathRef.current = selectedPath;
  }, [selectedPath]);

  useLayoutEffect(() => {
    const listElement = listRef.current;

    if (!listElement) {
      return;
    }

    const updateViewport = (): void => {
      setViewportHeight(listElement.clientHeight);
      setScrollTop(listElement.scrollTop);
    };

    updateViewport();

    const resizeObserver = new ResizeObserver(updateViewport);
    resizeObserver.observe(listElement);

    return () => {
      resizeObserver.disconnect();
    };
  }, []);

  useEffect(() => {
    dismissContextMenu();
  }, [dismissContextMenu, projectId]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    const currentFile = files.find((file) => file.path === contextMenu.filePath);

    if (!currentFile) {
      dismissContextMenu();
      return;
    }

    const disabled = currentFile.status === "deleted";

    if (disabled !== contextMenu.disabled) {
      setContextMenu((currentMenu) =>
        currentMenu?.filePath === contextMenu.filePath
          ? { ...currentMenu, disabled }
          : currentMenu
      );
    }
  }, [contextMenu, dismissContextMenu, files]);

  useEffect(() => {
    const listElement = listRef.current;

    if (!listElement || selectedIndex < 0) {
      return;
    }

    if (contextSelectedPathRef.current === selectedPath) {
      contextSelectedPathRef.current = undefined;
      return;
    }

    contextSelectedPathRef.current = undefined;

    shouldMoveFileListFocusRef.current =
      document.activeElement instanceof HTMLElement &&
      listElement.contains(document.activeElement) &&
      document.activeElement.matches("button");

    const nextScrollTop = nextFileListScrollTopForSelection({
      clientHeight: listElement.clientHeight,
      currentScrollTop: listElement.scrollTop,
      selectedIndex
    });

    if (nextScrollTop !== listElement.scrollTop) {
      listElement.scrollTop = nextScrollTop;
      setScrollTop(nextScrollTop);
    }
  }, [selectedIndex]);

  useLayoutEffect(() => {
    const listElement = listRef.current;

    const focusedRowPath = focusedRowPathRef.current;
    const focusedRowRemoved =
      document.activeElement === document.body &&
      focusedRowPath !== undefined &&
      !files.some((file) => file.path === focusedRowPath);

    if (
      !listElement ||
      !selectedPath ||
      (!shouldMoveFileListFocusRef.current && !focusedRowRemoved)
    ) {
      return;
    }

    const selectedButton = [
      ...listElement.querySelectorAll<HTMLButtonElement>("button[data-file-path]")
    ].find((button) => button.dataset.filePath === selectedPath);

    if (!selectedButton) {
      return;
    }

    selectedButton.focus({ preventScroll: true });
    shouldMoveFileListFocusRef.current = false;
  }, [endIndex, selectedPath, startIndex]);

  return (
    <div
      className={styles.fileList}
      onBlur={(event) => {
        if (event.relatedTarget !== null) {
          focusedRowPathRef.current = undefined;
        }
      }}
      onFocus={(event) => {
        if (event.target instanceof HTMLButtonElement) {
          focusedRowPathRef.current = event.target.dataset.filePath;
        }
      }}
      onScroll={(event) => {
        setScrollTop(event.currentTarget.scrollTop);
        closeContextMenu();
      }}
      ref={listRef}
    >
      <div
        className={styles.fileListVirtualSpacer}
        style={{ height: `${String(files.length * fileListRowHeight)}px` }}
      >
        <div
          className={styles.fileListVirtualItems}
          style={{
            transform: `translateY(${String(startIndex * fileListRowHeight)}px)`
          }}
        >
          {renderedFiles.map((file, index) => (
            <FileButton
              commentCount={commentCountByPath.get(file.path)?.anchored ?? 0}
              outdatedCommentCount={commentCountByPath.get(file.path)?.outdated ?? 0}
              file={file}
              isSelected={selectedPath === file.path}
              key={file.path}
              onContextMenu={openContextMenu}
              onSelect={onSelect}
              position={startIndex + index + 1}
              total={files.length}
            />
          ))}
        </div>
      </div>
      {contextMenu ? (
        <FileContextMenu
          disabled={contextMenu.disabled}
          filePath={contextMenu.filePath}
          left={contextMenu.left}
          onClose={closeContextMenu}
          onDismiss={dismissContextMenu}
          onOpenInEditor={onOpenInEditor}
          onShowInFinder={onShowInFinder}
          top={contextMenu.top}
        />
      ) : null}
    </div>
  );
}

export function FileContextMenu({
  disabled = false,
  filePath,
  left,
  onClose,
  onDismiss,
  onOpenInEditor,
  onShowInFinder,
  top
}: {
  readonly disabled?: boolean;
  readonly filePath: string;
  readonly left: number;
  readonly onClose: () => void;
  readonly onDismiss: () => void;
  readonly onOpenInEditor: (path: string) => void;
  readonly onShowInFinder: (path: string) => void;
  readonly top: number;
}): React.JSX.Element {
  const filename = splitPath(filePath).filename;

  return (
    <ContextMenu
      ariaLabel={`File actions for ${filename}`}
      items={[
        {
          disabled,
          icon: <ExternalLink size={14} strokeWidth={1.4} aria-hidden />,
          id: "open-in-editor",
          label: "Open in Editor",
          onSelect: () => onOpenInEditor(filePath)
        },
        {
          disabled,
          icon: <FolderOpen size={14} strokeWidth={1.4} aria-hidden />,
          id: "show-in-finder",
          label: "Show in Finder",
          onSelect: () => onShowInFinder(filePath)
        }
      ]}
      left={left}
      onClose={onClose}
      onDismiss={onDismiss}
      top={top}
    />
  );
}

function countLabel(count: number, noun: string): string {
  return count > 0 ? `, ${String(count)} ${noun}${count === 1 ? "" : "s"}` : "";
}

export const FileButton = memo(function FileButton({
  commentCount,
  file,
  isSelected,
  onContextMenu,
  onSelect,
  outdatedCommentCount,
  position,
  total
}: {
  readonly commentCount: number;
  readonly file: ReviewFileView;
  readonly isSelected: boolean;
  readonly onContextMenu?: (
    file: ReviewFileView,
    event: React.MouseEvent<HTMLButtonElement>
  ) => void;
  readonly onSelect: (path: string) => void;
  readonly outdatedCommentCount: number;
  readonly position: number;
  readonly total: number;
}): React.JSX.Element {
  const parts = splitPath(file.path);

  return (
    <button
      aria-label={`${parts.filename} ${file.status}${file.invalidated ? " changed after review" : ""}${parts.dirname ? `, in ${parts.dirname}` : ""}${countLabel(commentCount, "comment")}${countLabel(outdatedCommentCount, "outdated comment")}`}
      aria-posinset={position}
      aria-setsize={total}
      className={styles.fileItem}
      data-file-path={file.path}
      data-attention={file.invalidated ? true : undefined}
      data-selected={isSelected}
      onClick={() => {
        onSelect(file.path);
      }}
      onContextMenu={(event) => {
        onContextMenu?.(file, event);
      }}
      type="button"
    >
      <ChangeTypeTile status={file.status} />
      <span className={styles.fileCopy}>
        <span className={styles.fileNameLine}>
          <MiddleTruncatedName name={parts.filename} title={file.path} />
          {commentCount > 0 ? (
            <span className={styles.commentBadge} title="Review comments">
              <MessageSquare size={11} strokeWidth={1.4} aria-hidden />
              {commentCount}
            </span>
          ) : null}
          {outdatedCommentCount > 0 ? (
            <span className={styles.outdatedCommentBadge} title="Outdated comments">
              <MessageSquareDashed size={11} strokeWidth={1.4} aria-hidden />
              {outdatedCommentCount}
            </span>
          ) : null}
        </span>
        {parts.dirname ? <span className={styles.fileDir}>{parts.dirname}</span> : null}
      </span>
      <DiffStats additions={file.additions} deletions={file.deletions} />
      <ReviewStateGlyph state={reviewState(file)} />
    </button>
  );
});

function MiddleTruncatedName({
  name,
  title
}: {
  readonly name: string;
  readonly title: string;
}): React.JSX.Element {
  const { head, tail } = middleTruncationParts(name);

  return (
    <span className={styles.fileName} title={title}>
      <span className={styles.fileNameHead}>{head}</span>
      {tail ? <span className={styles.fileNameTail}>{tail}</span> : null}
    </span>
  );
}

function DiffStats({
  additions,
  deletions
}: {
  readonly additions: number;
  readonly deletions: number;
}): React.JSX.Element {
  const changed = additions + deletions;

  if (changed === 0) {
    return (
      <span className={styles.fileStats} title="No line changes">
        <span className={styles.statsBar} aria-hidden>
          {Array.from({ length: 5 }, (_, index) => (
            <span data-kind="none" key={String(index)} />
          ))}
        </span>
      </span>
    );
  }

  const addBlocks = Math.round((additions / changed) * 5);

  return (
    <span className={styles.fileStats}>
      <span className={styles.addText}>+{additions}</span>
      <span className={styles.delText}>-{deletions}</span>
      <span className={styles.statsBar} aria-hidden>
        {Array.from({ length: 5 }, (_, index) => (
          <span data-kind={index < addBlocks ? "add" : "del"} key={String(index)} />
        ))}
      </span>
    </span>
  );
}
