import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from "react";
import {
  FileDiff,
  VirtualizerContext,
  WorkerPoolContextProvider
} from "@pierre/diffs/react";
import {
  Virtualizer as DiffsVirtualizer,
  type OnDiffLineClickProps,
  type SelectedLineRange
} from "@pierre/diffs";

import styles from "./diff-surface.module.css";
import {
  normalizeDiffScrollPosition,
  topDiffScrollPosition,
  type DiffScrollPosition
} from "./diff-scroll-state.js";
import { createReadyDiffParseState, type DiffParseState } from "./diff-parse-state.js";
import {
  createDiffsFileDiffOptions,
  createDiffsFocusedFileDiff,
  createDiffsRenderModel,
  createDiffsWorkerPoolOptions,
  diffFocusClassName,
  diffsVirtualFileMetrics,
  diffsWorkerHighlighterOptions,
  resolveWhitespaceDisplay,
  type DiffSideFocus,
  type DiffsRenderModel,
  type WhitespaceNotice
} from "./diffs-renderer.js";
import { sinceReviewParseTimeoutMs } from "../shared/review-diff-model.js";
import { ReviewCommentAnnotation } from "./review-comment-annotation.js";
import { ImageDiff } from "./image-diff.js";
import {
  commentSavePendingMatchesAnnotation,
  reviewCommentAnchor,
  reviewCommentAnnotations,
  type CommentSavePending,
  type CommentSelection,
  type ReviewCommentAnnotationMetadata,
  type ReviewCommentDraft
} from "./review-comments.js";
import { classList, type DiffMode } from "./review-view-model.js";

export function DiffSurface({
  commentDraft,
  commentEdits,
  comments,
  diffHash,
  diffMode,
  diffSideFocus,
  filePath,
  ignoreWhitespace,
  newText,
  notice,
  oldText,
  loadImage,
  onCancelComment,
  onCommentDraftBodyChange,
  onCommentEditChange,
  onDeleteComment,
  onReadOnlyParseFailed,
  onRenderModelReady,
  onSaveComment,
  onScrollPositionChange,
  onStartComment,
  onUpdateComment,
  patch,
  pendingCommentSave,
  previousPath,
  readOnly,
  resolvedTheme,
  refObject,
  scrollKey,
  scrollPosition,
  status,
  visiblePendingCommentSave,
  wrapLines
}: {
  readonly commentDraft: ReviewCommentDraft | undefined;
  readonly commentEdits: ReadonlyMap<string, string>;
  readonly comments: readonly ReviewCommentView[];
  readonly diffHash: string;
  readonly diffMode: DiffMode;
  readonly diffSideFocus: DiffSideFocus;
  readonly filePath: string;
  readonly ignoreWhitespace: boolean;
  readonly newText: string | undefined;
  /** A status line above the diff, such as the since-review notice. */
  readonly notice?: string;
  readonly oldText: string | undefined;
  readonly loadImage?: (side: FileImageSide) => Promise<FileImageView | null>;
  readonly onCancelComment: () => void;
  readonly onCommentDraftBodyChange: (body: string) => void;
  readonly onCommentEditChange: (commentId: string, body: string | undefined) => void;
  readonly onDeleteComment: (commentId: string) => void;
  /** Called when a read-only diff could not be parsed within its time bound. */
  readonly onReadOnlyParseFailed?: (diffHash: string) => void;
  readonly onRenderModelReady: (filePath: string, parseMs: number) => void;
  readonly onSaveComment: () => Promise<boolean>;
  readonly onScrollPositionChange: (
    scrollKey: string,
    position: DiffScrollPosition
  ) => void;
  readonly onStartComment: (selection: CommentSelection) => void;
  readonly onUpdateComment: (commentId: string, body: string) => Promise<boolean>;
  readonly patch: string;
  readonly pendingCommentSave: CommentSavePending | undefined;
  readonly previousPath: string | undefined;
  /** No line selection and no comments; the parse is time bounded. */
  readonly readOnly?: boolean;
  readonly resolvedTheme: "dark" | "light";
  readonly refObject: React.RefObject<HTMLDivElement | null>;
  readonly scrollKey: string;
  readonly scrollPosition: DiffScrollPosition | undefined;
  readonly status: ReviewFileView["status"];
  readonly visiblePendingCommentSave: CommentSavePending | undefined;
  readonly wrapLines: boolean;
}): React.JSX.Element {
  const parseKey = `${filePath}:${diffHash}:${ignoreWhitespace ? "ws-ignored" : "ws-shown"}`;
  const effectiveDiffMode = status === "added" ? "unified" : diffMode;
  const visualDiffLayout =
    status === "added" || status === "deleted" || diffSideFocus !== "both"
      ? "single"
      : diffMode;
  const parseTimeout = readOnly ? { parseTimeoutMs: sinceReviewParseTimeoutMs } : {};
  const [parseState, setParseState] = useState<DiffParseState>(() =>
    createReadyDiffParseState({
      diffHash,
      filePath,
      ignoreWhitespace,
      newText,
      oldText,
      parseKey,
      ...parseTimeout,
      patch,
      previousPath,
      status
    })
  );
  const parsedModel =
    parseState.key === parseKey && parseState.status === "ready"
      ? parseState.model
      : undefined;
  const selection = useCommentLineSelection(
    refObject,
    parseKey,
    commentDraft,
    onStartComment
  );
  const fileDiffOptions = useMemo(
    () => ({
      ...createDiffsFileDiffOptions<ReviewCommentAnnotationMetadata>({
        diffMode: effectiveDiffMode,
        resolvedTheme,
        wrapLines
      }),
      enableLineSelection: !readOnly,
      lineHoverHighlight: "both" as const,
      ...(readOnly ? {} : selection.options)
    }),
    [effectiveDiffMode, readOnly, resolvedTheme, selection.options, wrapLines]
  );
  const {
    diffHash: draftDiffHash,
    lineEnd: draftLineEnd,
    lineStart: draftLineStart,
    path: draftPath,
    side: draftSide
  } = commentDraft ?? {};
  // Pierre rebuilds the diff when annotations change. Text belongs to the editor;
  // only a change in placement should invalidate the draft annotation's layout.
  const annotationDraft = useMemo(
    () =>
      draftDiffHash !== undefined &&
      draftLineEnd !== undefined &&
      draftLineStart !== undefined &&
      draftPath !== undefined &&
      draftSide !== undefined
        ? {
            body: "",
            diffHash: draftDiffHash,
            lineEnd: draftLineEnd,
            lineStart: draftLineStart,
            path: draftPath,
            side: draftSide
          }
        : undefined,
    [draftDiffHash, draftLineEnd, draftLineStart, draftPath, draftSide]
  );
  const lineAnnotations = useMemo(
    () =>
      reviewCommentAnnotations({
        comments,
        draft: annotationDraft
      }),
    [annotationDraft, comments]
  );
  // Parsed at most once per diff, so a comment change does not reparse the file.
  const canonicalModel = useMemo(() => {
    let model: DiffsRenderModel | undefined;
    return () =>
      (model ??= createDiffsRenderModel({
        diffHash,
        filePath,
        ...(newText !== undefined ? { newText } : {}),
        ...(oldText !== undefined ? { oldText } : {}),
        ...(readOnly ? { parseTimeoutMs: sinceReviewParseTimeoutMs } : {}),
        patch,
        ...(previousPath !== undefined ? { previousPath } : {}),
        status
      }));
  }, [diffHash, filePath, newText, oldText, patch, previousPath, readOnly, status]);
  const whitespaceDisplay = useMemo(
    () =>
      parsedModel === undefined
        ? undefined
        : ignoreWhitespace
          ? resolveWhitespaceDisplay({
              anchors: lineAnnotations.map(reviewCommentAnchor),
              canonical: canonicalModel,
              ignored: parsedModel
            })
          : { model: parsedModel },
    [canonicalModel, ignoreWhitespace, lineAnnotations, parsedModel]
  );
  const model = whitespaceDisplay?.model;
  const focusedFileDiff = useMemo(
    () =>
      model?.kind === "diff"
        ? createDiffsFocusedFileDiff(model.fileDiff, diffSideFocus)
        : undefined,
    [diffSideFocus, model]
  );
  const workerPoolOptions = useMemo(() => createDiffsWorkerPoolOptions(), []);

  useLayoutEffect(() => {
    if (parseState.key === parseKey && parseState.status === "ready") {
      return;
    }

    setParseState(
      createReadyDiffParseState({
        diffHash,
        filePath,
        ignoreWhitespace,
        newText,
        oldText,
        parseKey,
        ...(readOnly ? { parseTimeoutMs: sinceReviewParseTimeoutMs } : {}),
        patch,
        previousPath,
        status
      })
    );
  }, [
    diffHash,
    filePath,
    ignoreWhitespace,
    newText,
    oldText,
    parseKey,
    parseState.key,
    parseState.status,
    patch,
    previousPath,
    readOnly,
    status
  ]);

  useEffect(() => {
    if (parseState.key === parseKey && parseState.status === "ready") {
      onRenderModelReady(filePath, parseState.parseMs);
      if (
        readOnly &&
        parseState.model.kind === "fallback" &&
        parseState.model.whitespaceOnly !== true
      ) {
        onReadOnlyParseFailed?.(diffHash);
      }
    }
  }, [
    diffHash,
    filePath,
    onReadOnlyParseFailed,
    onRenderModelReady,
    parseKey,
    parseState,
    readOnly,
    status
  ]);

  return (
    <>
      {notice ? (
        <p className={styles.diffWhitespaceNotice} role="status">
          {notice}
        </p>
      ) : null}
      {whitespaceDisplay?.notice ? (
        <p className={styles.diffWhitespaceNotice} role="status">
          {whitespaceNoticeText[whitespaceDisplay.notice]}
        </p>
      ) : null}
      <DiffsVirtualizedSurface
        contentReady={Boolean(model)}
        diffLayout={visualDiffLayout}
        horizontalScrollbarsEnabled={Boolean(focusedFileDiff) && !wrapLines}
        refObject={refObject}
        onScrollPositionChange={onScrollPositionChange}
        scrollKey={scrollKey}
        scrollPosition={scrollPosition}
      >
        {!model ? (
          <div className={styles.diffPreparingState} role="status">
            <span className={styles.loadingMiniMark} aria-hidden />
            <span>Preparing diff</span>
          </div>
        ) : null}
        {model?.kind === "fallback" ? (
          loadImage && binaryPatch(patch) ? (
            <ImageDiff
              diffHash={diffHash}
              diffSideFocus={diffSideFocus}
              fallback={<DiffFallback title={model.title} detail={model.detail} />}
              loadImage={loadImage}
              status={status}
            />
          ) : (
            <DiffFallback
              title={model.title}
              detail={model.detail}
              {...(model.hint ? { hint: model.hint } : {})}
            />
          )
        ) : null}
        {focusedFileDiff ? (
          <WorkerPoolContextProvider
            highlighterOptions={diffsWorkerHighlighterOptions}
            poolOptions={workerPoolOptions}
          >
            <FileDiff
              className={classList(
                styles.diffsFileDiff,
                diffFocusClassName(diffSideFocus)
              )}
              fileDiff={focusedFileDiff}
              key={focusedFileDiff.cacheKey ?? `${focusedFileDiff.name}:${diffSideFocus}`}
              lineAnnotations={lineAnnotations}
              metrics={diffsVirtualFileMetrics}
              options={fileDiffOptions}
              selectedLines={selection.lines}
              renderAnnotation={(annotation) => (
                <ReviewCommentAnnotation
                  annotation={
                    annotation.metadata.kind === "draft" && commentDraft
                      ? {
                          ...annotation,
                          metadata: { kind: "draft", draft: commentDraft }
                        }
                      : annotation
                  }
                  editingBody={
                    annotation.metadata.kind === "comment"
                      ? commentEdits.get(annotation.metadata.comment.id)
                      : undefined
                  }
                  onCancelDraft={onCancelComment}
                  onDeleteComment={onDeleteComment}
                  onDraftBodyChange={onCommentDraftBodyChange}
                  onEditingBodyChange={onCommentEditChange}
                  onSaveDraft={onSaveComment}
                  onUpdateComment={onUpdateComment}
                  saving={commentSavePendingMatchesAnnotation(
                    pendingCommentSave,
                    annotation
                  )}
                  showSaving={commentSavePendingMatchesAnnotation(
                    visiblePendingCommentSave,
                    annotation
                  )}
                />
              )}
            />
          </WorkerPoolContextProvider>
        ) : null}
      </DiffsVirtualizedSurface>
    </>
  );
}

function DiffsVirtualizedSurface({
  children,
  contentReady,
  diffLayout,
  horizontalScrollbarsEnabled,
  onScrollPositionChange,
  scrollKey,
  scrollPosition,
  refObject
}: {
  readonly children: React.ReactNode;
  readonly contentReady: boolean;
  readonly diffLayout: DiffMode | "single";
  readonly horizontalScrollbarsEnabled: boolean;
  readonly onScrollPositionChange: (
    scrollKey: string,
    position: DiffScrollPosition
  ) => void;
  readonly refObject: React.RefObject<HTMLDivElement | null>;
  readonly scrollKey: string;
  readonly scrollPosition: DiffScrollPosition | undefined;
}): React.JSX.Element {
  const [virtualizer] = useState(
    () =>
      new DiffsVirtualizer({
        intersectionObserverMargin: 600,
        overscrollSize: 1_200,
        resizeDebugging: false
      })
  );
  const lastRestoreTokenRef = useRef<string | undefined>(undefined);
  const restoreRunIdRef = useRef(0);
  const scrollPersistenceEnabledRef = useRef(false);
  const surfaceNodeRef = useRef<HTMLDivElement | null>(null);
  const [surfaceNode, setSurfaceNode] = useState<HTMLDivElement | null>(null);
  const setDiffSurfaceRef = useCallback(
    (node: HTMLDivElement | null) => {
      refObject.current = node;
      surfaceNodeRef.current = node;
      setSurfaceNode(node);

      if (node) {
        virtualizer.setup(node);
      } else {
        virtualizer.cleanUp();
      }
    },
    [refObject, virtualizer]
  );
  const handleScroll = useCallback(
    (event: React.UIEvent<HTMLDivElement>) => {
      if (!scrollPersistenceEnabledRef.current) {
        return;
      }

      onScrollPositionChange(
        scrollKey,
        normalizeDiffScrollPosition({
          left: event.currentTarget.scrollLeft,
          top: event.currentTarget.scrollTop
        })
      );
    },
    [onScrollPositionChange, scrollKey]
  );

  useLayoutEffect(() => {
    const surfaceNode = surfaceNodeRef.current;

    if (!surfaceNode) {
      return undefined;
    }

    const restoreToken = `${scrollKey}:${contentReady ? "ready" : "pending"}`;

    if (lastRestoreTokenRef.current === restoreToken) {
      return undefined;
    }

    lastRestoreTokenRef.current = restoreToken;
    const restoreRunId = restoreRunIdRef.current + 1;
    restoreRunIdRef.current = restoreRunId;
    scrollPersistenceEnabledRef.current = false;

    const restoreSurfaceNode = surfaceNode;
    const nextScrollPosition = scrollPosition ?? topDiffScrollPosition;
    const hasSavedScrollPosition = scrollPosition !== undefined;
    let animationFrameId: number | undefined;
    let frameCount = 0;
    let lastClientHeight = -1;
    let lastScrollHeight = -1;
    let lastScrollWidth = -1;
    const resizeObservedElements = new Set<Element>();
    let restoreActive = true;
    let stableFrameCount = 0;
    const requiredStableFrames = hasSavedScrollPosition && contentReady ? 120 : 12;
    const maximumRestoreFrames = hasSavedScrollPosition && contentReady ? 900 : 120;

    function stopRestoreWatchers(): void {
      restoreActive = false;
      resizeObserver.disconnect();
      mutationObserver.disconnect();
      if (animationFrameId !== undefined) {
        window.cancelAnimationFrame(animationFrameId);
        animationFrameId = undefined;
      }
    }

    function cancelRestore(): void {
      if (restoreRunIdRef.current !== restoreRunId) {
        return;
      }

      restoreRunIdRef.current += 1;
      stopRestoreWatchers();
      scrollPersistenceEnabledRef.current = true;
    }

    function restoreScrollPosition(node: HTMLDivElement): void {
      node.scrollLeft = nextScrollPosition.left;
      node.scrollTop = nextScrollPosition.top;
    }

    function scheduleRestore(): void {
      if (!restoreActive || animationFrameId !== undefined) {
        return;
      }

      animationFrameId = window.requestAnimationFrame(restoreUntilStable);
    }

    function resetStability(): void {
      if (!restoreActive || restoreRunIdRef.current !== restoreRunId) {
        return;
      }

      stableFrameCount = 0;
      observeResizeTargets();
      scheduleRestore();
    }

    function observeResizeTarget(element: Element): void {
      if (resizeObservedElements.has(element)) {
        return;
      }

      resizeObservedElements.add(element);
      resizeObserver.observe(element);
    }

    function observeResizeTargets(): void {
      observeResizeTarget(restoreSurfaceNode);
      for (const child of restoreSurfaceNode.children) {
        observeResizeTarget(child);
      }
    }

    function restoreUntilStable(): void {
      animationFrameId = undefined;

      if (!restoreActive || restoreRunIdRef.current !== restoreRunId) {
        return;
      }

      frameCount += 1;
      restoreScrollPosition(restoreSurfaceNode);

      const restored =
        Math.abs(restoreSurfaceNode.scrollLeft - nextScrollPosition.left) <= 1 &&
        Math.abs(restoreSurfaceNode.scrollTop - nextScrollPosition.top) <= 1;
      const clientHeightStable = restoreSurfaceNode.clientHeight === lastClientHeight;
      const scrollHeightStable = restoreSurfaceNode.scrollHeight === lastScrollHeight;
      const scrollWidthStable = restoreSurfaceNode.scrollWidth === lastScrollWidth;

      stableFrameCount =
        restored && clientHeightStable && scrollHeightStable && scrollWidthStable
          ? stableFrameCount + 1
          : 0;
      lastClientHeight = restoreSurfaceNode.clientHeight;
      lastScrollHeight = restoreSurfaceNode.scrollHeight;
      lastScrollWidth = restoreSurfaceNode.scrollWidth;

      if (frameCount < maximumRestoreFrames && stableFrameCount < requiredStableFrames) {
        scheduleRestore();
        return;
      }

      stopRestoreWatchers();
      scrollPersistenceEnabledRef.current = true;
      onScrollPositionChange(
        scrollKey,
        normalizeDiffScrollPosition({
          left: restoreSurfaceNode.scrollLeft,
          top: restoreSurfaceNode.scrollTop
        })
      );
    }

    const resizeObserver = new ResizeObserver(resetStability);
    const mutationObserver = new MutationObserver(resetStability);
    observeResizeTargets();
    mutationObserver.observe(restoreSurfaceNode, {
      childList: true,
      subtree: true
    });
    restoreSurfaceNode.addEventListener("pointerdown", cancelRestore);
    restoreSurfaceNode.addEventListener("touchstart", cancelRestore, {
      passive: true
    });
    restoreSurfaceNode.addEventListener("wheel", cancelRestore, { passive: true });
    scheduleRestore();

    return () => {
      restoreRunIdRef.current += 1;
      stopRestoreWatchers();
      restoreSurfaceNode.removeEventListener("pointerdown", cancelRestore);
      restoreSurfaceNode.removeEventListener("touchstart", cancelRestore);
      restoreSurfaceNode.removeEventListener("wheel", cancelRestore);
    };
  }, [contentReady, onScrollPositionChange, scrollKey, scrollPosition]);

  return (
    <VirtualizerContext.Provider value={virtualizer}>
      <div
        className={styles.diffSurface}
        data-diff-layout={diffLayout}
        onScroll={handleScroll}
        ref={setDiffSurfaceRef}
      >
        {children}
        <DiffHorizontalScrollbars
          enabled={horizontalScrollbarsEnabled}
          refreshKey={scrollKey}
          surface={surfaceNode}
        />
        <div className={styles.diffEndSpacer} aria-hidden />
      </div>
    </VirtualizerContext.Provider>
  );
}

function DiffHorizontalScrollbars({
  enabled,
  refreshKey,
  surface
}: {
  readonly enabled: boolean;
  readonly refreshKey: string;
  readonly surface: HTMLDivElement | null;
}): React.JSX.Element | null {
  const [scrollers, setScrollers] = useState<readonly HTMLElement[]>([]);

  useLayoutEffect(() => {
    if (!enabled || !surface) {
      setScrollers([]);
      return undefined;
    }

    const activeSurface = surface;
    let animationFrameId: number | undefined;
    let retryFrames = 0;
    const resizeObserver = new ResizeObserver(scheduleDiscovery);

    function scheduleDiscovery(): void {
      if (animationFrameId !== undefined) {
        return;
      }

      animationFrameId = window.requestAnimationFrame(discoverScrollers);
    }

    function discoverScrollers(): void {
      animationFrameId = undefined;
      resizeObserver.disconnect();

      const candidates = Array.from(activeSurface.querySelectorAll("diffs-container"))
        .flatMap((host) =>
          Array.from(host.shadowRoot?.querySelectorAll("[data-code]") ?? [])
        )
        .filter(
          (candidate): candidate is HTMLElement => candidate instanceof HTMLElement
        );
      const nextScrollers = candidates.filter(
        (candidate) =>
          candidate.getBoundingClientRect().width > 0 &&
          candidate.scrollWidth - candidate.clientWidth > 1
      );

      setScrollers((current) =>
        sameElements(current, nextScrollers) ? current : nextScrollers
      );

      resizeObserver.observe(activeSurface);
      for (const candidate of candidates) {
        resizeObserver.observe(candidate);
      }

      retryFrames += 1;
      if (retryFrames < 120 && nextScrollers.length === 0) {
        scheduleDiscovery();
      }
    }

    const mutationObserver = new MutationObserver(scheduleDiscovery);
    mutationObserver.observe(activeSurface, { childList: true, subtree: true });
    discoverScrollers();

    return () => {
      mutationObserver.disconnect();
      resizeObserver.disconnect();
      if (animationFrameId !== undefined) {
        window.cancelAnimationFrame(animationFrameId);
      }
    };
  }, [enabled, refreshKey, surface]);

  if (scrollers.length === 0) {
    return null;
  }

  return (
    <div
      className={styles.horizontalScrollbars}
      data-diff-horizontal-scrollbars
      style={{
        gridTemplateColumns: `repeat(${String(scrollers.length)}, minmax(0, 1fr))`
      }}
    >
      {scrollers.map((scroller, index) => (
        <DiffHorizontalScrollbar
          key={`${refreshKey}:${String(index)}`}
          label={`Horizontal diff scrollbar ${String(index + 1)} of ${String(scrollers.length)}`}
          scroller={scroller}
        />
      ))}
    </div>
  );
}

function DiffHorizontalScrollbar({
  label,
  scroller
}: {
  readonly label: string;
  readonly scroller: HTMLElement;
}): React.JSX.Element {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const dragOffsetRef = useRef<number | undefined>(undefined);
  const [metrics, setMetrics] = useState(() => horizontalScrollbarMetrics(scroller, 0));

  const updateMetrics = useCallback(() => {
    setMetrics(horizontalScrollbarMetrics(scroller, trackRef.current?.clientWidth ?? 0));
  }, [scroller]);

  useLayoutEffect(() => {
    const resizeObserver = new ResizeObserver(updateMetrics);
    const track = trackRef.current;

    if (track) {
      resizeObserver.observe(track);
    }
    resizeObserver.observe(scroller);
    scroller.addEventListener("scroll", updateMetrics, { passive: true });
    updateMetrics();

    return () => {
      resizeObserver.disconnect();
      scroller.removeEventListener("scroll", updateMetrics);
    };
  }, [scroller, updateMetrics]);

  const setScrollFromPointer = useCallback(
    (clientX: number) => {
      const track = trackRef.current;
      const dragOffset = dragOffsetRef.current;

      if (!track || dragOffset === undefined || metrics.maxScrollLeft <= 0) {
        return;
      }

      const trackRect = track.getBoundingClientRect();
      const travel = Math.max(1, trackRect.width - metrics.thumbWidth);
      const thumbLeft = Math.min(
        travel,
        Math.max(0, clientX - trackRect.left - dragOffset)
      );

      scroller.scrollLeft = (thumbLeft / travel) * metrics.maxScrollLeft;
    },
    [metrics.maxScrollLeft, metrics.thumbWidth, scroller]
  );

  return (
    <div
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemax={Math.round(metrics.maxScrollLeft)}
      aria-valuemin={0}
      aria-valuenow={Math.round(metrics.scrollLeft)}
      className={styles.horizontalScrollbarTrack}
      onKeyDown={(event) => {
        const increment = event.shiftKey ? 160 : 40;

        switch (event.key) {
          case "ArrowLeft":
            scroller.scrollLeft -= increment;
            break;
          case "ArrowRight":
            scroller.scrollLeft += increment;
            break;
          case "Home":
            scroller.scrollLeft = 0;
            break;
          case "End":
            scroller.scrollLeft = metrics.maxScrollLeft;
            break;
          default:
            return;
        }

        event.preventDefault();
      }}
      onPointerDown={(event) => {
        const thumb = thumbRef.current;
        const thumbRect = thumb?.getBoundingClientRect();
        const pointerInsideThumb =
          thumbRect !== undefined &&
          event.clientX >= thumbRect.left &&
          event.clientX <= thumbRect.right;

        dragOffsetRef.current = pointerInsideThumb
          ? event.clientX - thumbRect.left
          : metrics.thumbWidth / 2;
        event.currentTarget.setPointerCapture(event.pointerId);
        setScrollFromPointer(event.clientX);
        event.preventDefault();
      }}
      onPointerMove={(event) => {
        if (dragOffsetRef.current !== undefined) {
          setScrollFromPointer(event.clientX);
        }
      }}
      onPointerUp={(event) => {
        dragOffsetRef.current = undefined;
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onWheel={(event) => {
        scroller.scrollLeft += event.deltaX || event.deltaY;
        event.preventDefault();
      }}
      ref={trackRef}
      role="scrollbar"
      tabIndex={0}
    >
      <div
        className={styles.horizontalScrollbarThumb}
        ref={thumbRef}
        style={{
          transform: `translateX(${String(metrics.thumbLeft)}px)`,
          width: `${String(metrics.thumbWidth)}px`
        }}
      />
    </div>
  );
}

function horizontalScrollbarMetrics(
  scroller: HTMLElement,
  trackWidth: number
): {
  readonly maxScrollLeft: number;
  readonly scrollLeft: number;
  readonly thumbLeft: number;
  readonly thumbWidth: number;
} {
  const maxScrollLeft = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
  const minimumThumbWidth = Math.min(44, trackWidth);
  const proportionalWidth =
    scroller.scrollWidth > 0
      ? (scroller.clientWidth / scroller.scrollWidth) * trackWidth
      : 0;
  const thumbWidth = Math.max(minimumThumbWidth, Math.min(trackWidth, proportionalWidth));
  const travel = Math.max(0, trackWidth - thumbWidth);
  const scrollLeft = Math.min(maxScrollLeft, Math.max(0, scroller.scrollLeft));
  const thumbLeft = maxScrollLeft > 0 ? (scrollLeft / maxScrollLeft) * travel : 0;

  return { maxScrollLeft, scrollLeft, thumbLeft, thumbWidth };
}

function sameElements(
  current: readonly HTMLElement[],
  next: readonly HTMLElement[]
): boolean {
  return (
    current.length === next.length &&
    current.every((element, index) => element === next[index])
  );
}

const whitespaceNoticeText: Record<WhitespaceNotice, string> = {
  comments:
    "Whitespace is shown for this file because it has comments on lines that only changed whitespace.",
  partial:
    "Whitespace is shown for this file because it is too large to compare with whitespace ignored."
};

function DiffFallback({
  detail,
  hint,
  title
}: {
  readonly detail: string;
  readonly hint?: string;
  readonly title: string;
}): React.JSX.Element {
  return (
    <section className={styles.diffFallback}>
      <div className={styles.diffFallbackTitle}>{title}</div>
      {detail.length > 0 ? <pre>{detail}</pre> : null}
      {hint ? <p className={styles.diffFallbackHint}>{hint}</p> : null}
    </section>
  );
}

function binaryPatch(patch: string): boolean {
  return /^Binary file changed /m.test(patch);
}

const commentSelectionMoveSlop = 10;

type CommentPointerSession = {
  pointerId: number;
  x: number;
  y: number;
  moved: boolean;
  active: boolean;
  released: boolean;
  suppressClick: boolean;
};

function useCommentLineSelection(
  surfaceRef: React.RefObject<HTMLDivElement | null>,
  fileKey: string,
  draft: ReviewCommentDraft | undefined,
  onSelect: (selection: CommentSelection) => void
) {
  const onSelectRef = useRef(onSelect);
  useLayoutEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  const session = useRef<CommentPointerSession | undefined>(undefined);
  const preview = useRef<SelectedLineRange | null>(null);
  const [, renderPreview] = useState(0);
  useEffect(() => {
    const surface = surfaceRef.current;
    if (!surface) return;
    function cancel() {
      if (session.current) {
        session.current.active = false;
        session.current.suppressClick = true;
      }
      preview.current = null;
      renderPreview((value) => value + 1);
    }
    function down(event: PointerEvent) {
      session.current = undefined;
      if (
        event.button !== 0 ||
        !event
          .composedPath()
          .some(
            (node) => node instanceof Element && node.hasAttribute("data-column-number")
          )
      )
        return;
      session.current = {
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        moved: false,
        active: true,
        released: false,
        suppressClick: false
      };
    }
    function move(event: PointerEvent) {
      const current = session.current;
      if (current?.active && current.pointerId === event.pointerId) {
        current.moved ||=
          Math.hypot(event.clientX - current.x, event.clientY - current.y) >
          commentSelectionMoveSlop;
      }
    }
    function up(event: PointerEvent) {
      move(event);
      if (session.current?.pointerId === event.pointerId) session.current.released = true;
    }
    surface.addEventListener("pointerdown", down, true);
    document.addEventListener("pointermove", move, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", cancel, true);
    window.addEventListener("blur", cancel);
    return () => {
      session.current = undefined;
      preview.current = null;
      surface.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("blur", cancel);
    };
  }, [fileKey, surfaceRef]);
  const options = useMemo(() => {
    function updatePreview(range: SelectedLineRange | null) {
      if (!session.current?.active) return;
      preview.current = range;
      renderPreview((value) => value + 1);
    }
    return {
      onLineSelectionStart: updatePreview,
      onLineSelectionChange: updatePreview,
      onLineSelectionEnd: (range: SelectedLineRange | null) => {
        const current = session.current;
        if (!current?.active || !current.released) return;
        current.active = false;
        preview.current = null;
        const multiple = range !== null && range.start !== range.end;
        const sameSide = range?.side && (!range.endSide || range.endSide === range.side);
        current.suppressClick =
          current.moved || multiple || Boolean(range?.endSide && !sameSide);
        if (multiple && range.side && (!range.endSide || range.endSide === range.side)) {
          onSelectRef.current({
            kind: "range",
            start: range.start,
            end: range.end,
            side: range.side
          });
        }
        renderPreview((value) => value + 1);
      },
      onLineNumberClick: (line: OnDiffLineClickProps) => {
        if (line.event.detail !== 0 && session.current?.suppressClick) return;
        onSelectRef.current({
          kind: "click",
          start: line.lineNumber,
          end: line.lineNumber,
          side: line.annotationSide
        });
      }
    };
  }, []);
  return {
    options,
    lines: session.current?.active
      ? preview.current
      : draft
        ? {
            start: draft.lineStart,
            end: draft.lineEnd,
            side: draft.side
          }
        : null
  };
}
