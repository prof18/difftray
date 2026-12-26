import {
  VirtualizedFileDiff,
  type FileDiff,
  type VirtualFileMetrics,
  type Virtualizer
} from "@pierre/diffs";
import type { FileDiffOptions } from "@pierre/diffs/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from "react";

import type { DiffSurfaceMode, DiffSurfaceScrollTarget } from "./surface-bridge.js";
import {
  surfaceCodePaddingTopPx,
  surfaceVirtualFileMetrics,
  type SurfaceAnnotationMetadata
} from "./surface-pierre-renderer.js";

type SurfaceFileDiffOptions = FileDiffOptions<SurfaceAnnotationMetadata, undefined>;

type RenderedDiff = {
  readonly instance: VirtualizedFileDiff<SurfaceAnnotationMetadata>;
  readonly node: HTMLElement;
};

type HeldLine = {
  readonly instance: RenderedDiff["instance"];
  /** Pixels from the visible edge to the top of the line. */
  readonly offset: number | "centre";
  readonly target: DiffSurfaceScrollTarget;
};

/** The last top line that was held, with its place and the visible edge at the end. */
type KeptLine = {
  readonly edge: number;
  readonly line: HeldLine;
  readonly top: number;
};

/** Keeps the virtual list in step with the layout of the code and finds lines in it. */
export function useSurfaceCodeLayout(
  surfaceRef: React.RefObject<HTMLElement | null>,
  virtualizer: Virtualizer,
  fontSizePx: number,
  diffMode: DiffSurfaceMode
): {
  readonly metrics: VirtualFileMetrics;
  readonly onPostRender: NonNullable<SurfaceFileDiffOptions["onPostRender"]>;
  readonly revealLine: (target: DiffSurfaceScrollTarget) => () => void;
} {
  const metrics = useMemo(() => surfaceVirtualFileMetrics(fontSizePx), [fontSizePx]);
  const applied = useRef({ diffMode, metrics });
  const rendered = useRef<RenderedDiff | null>(null);
  const activeHold = useRef<{ readonly line: HeldLine; readonly stop: () => void }>(null);
  const keptLine = useRef<KeptLine>(null);

  const onPostRender = useCallback<NonNullable<SurfaceFileDiffOptions["onPostRender"]>>(
    (node, instance, phase) => {
      rendered.current =
        phase !== "unmount" && isVirtualized(instance) ? { instance, node } : null;
    },
    []
  );

  /**
   * The line to keep through a change of the layout. Until the reader scrolls, it stays
   * the same line: a split row has an old and a new line, so reading it again after each
   * change could move the reader through a changed block.
   */
  const lineToKeep = useCallback((): HeldLine | undefined => {
    if (activeHold.current) return activeHold.current.line;
    const surface = surfaceRef.current;
    if (!surface || !rendered.current) return undefined;
    // The list still knows the position from before a page that got shorter moved it.
    const scrollTop = virtualizer.getScrollTop();
    if (scrollTop <= 0) return undefined;
    const { instance, node } = rendered.current;
    const edge = scrollTop + topInset(surface) - diffTop(surface, node);
    const kept = keptLine.current;
    if (kept?.line.instance === instance && Math.abs(kept.edge - edge) < 1) {
      const { line, side } = kept.line.target;
      // A new comment behind a bar moves the line, but not the scroll position.
      const top = instance.getLinePosition(line, side)?.top;
      if (top !== undefined && Math.abs(kept.top - top) < 1) return kept.line;
    }
    return readTopLine(instance, edge);
  }, [surfaceRef, virtualizer]);

  // Read while the page still has the old layout. With the new one in the page, the
  // browser may already have moved the scroll position of a file that got shorter.
  const topLine =
    applied.current.metrics === metrics && applied.current.diffMode === diffMode
      ? undefined
      : lineToKeep();

  /**
   * Keeps a line at its place in the viewport while the list replaces its estimated
   * heights with measured ones. Another diff or another held line ends it, and so does a
   * reader who scrolls. Returns the function that stops it.
   */
  const holdLine = useCallback(
    (line: HeldLine) => {
      activeHold.current?.stop();
      const surface = surfaceRef.current;
      const { instance, offset, target } = line;
      const reader = new AbortController();
      let frameId: number | undefined;
      let frames = 0;

      function stop(): void {
        reader.abort();
        if (frameId !== undefined) window.cancelAnimationFrame(frameId);
        if (activeHold.current?.stop === stop) activeHold.current = null;
      }

      function place(): void {
        if (!surface || rendered.current?.instance !== instance) {
          stop();
          return;
        }
        const position = instance.getLinePosition(target.line, target.side);
        if (position) {
          const start = diffTop(surface, rendered.current.node);
          const inset = topInset(surface);
          const top =
            start +
            position.top -
            (offset === "centre"
              ? (surface.clientHeight - position.height) / 2
              : inset + offset);
          const lastTop = surface.scrollHeight - surface.clientHeight;
          if (Math.abs(Math.max(0, Math.min(top, lastTop)) - surface.scrollTop) >= 1) {
            // The list remembers the scroll position and the height of the page. It
            // renders the wrong lines, or none, if it is not told that both changed.
            virtualizer.markDOMDirty();
            virtualizer.scrollTo({ behavior: "instant", top });
          }
          if (offset !== "centre") {
            keptLine.current = {
              edge: surface.scrollTop + inset - start,
              line,
              top: position.top
            };
          }
        }
        frames += 1;
        if (frames < 30) frameId = window.requestAnimationFrame(place);
        else stop();
      }

      for (const type of ["pointerdown", "touchstart", "wheel"]) {
        surface?.addEventListener(type, stop, {
          capture: true,
          passive: true,
          signal: reader.signal
        });
      }
      activeHold.current = { line, stop };
      place();
      return stop;
    },
    [surfaceRef, virtualizer]
  );

  const revealLine = useCallback(
    (target: DiffSurfaceScrollTarget) => {
      const instance = rendered.current?.instance;
      return instance
        ? holdLine({ instance, offset: "centre", target })
        : () => undefined;
    },
    [holdLine]
  );

  useLayoutEffect(() => {
    const previous = applied.current;
    if (previous.metrics === metrics && previous.diffMode === diffMode) return;
    applied.current = { diffMode, metrics };
    const instance = rendered.current?.instance;
    if (!instance) return;
    if (previous.metrics !== metrics) {
      // The diff component reads its metrics only when it mounts, so the mounted
      // instance gets the new ones here.
      instance.setMetrics(metrics);
      instance.rerender();
    }
    if (topLine?.instance === instance) holdLine(topLine);
  }, [diffMode, holdLine, metrics]);

  // The window tells a new width before the next frame. Until then the list has the row
  // heights of the old width, which fit the scroll position that it still knows.
  useEffect(() => {
    let width = surfaceRef.current?.clientWidth;

    function keepLine(): void {
      const nextWidth = surfaceRef.current?.clientWidth;
      if (nextWidth === width) return;
      width = nextWidth;
      const line = lineToKeep();
      // The list measures only rows that it draws again, and a new width draws none.
      if (rendered.current) virtualizer.requestHeightReconcile(rendered.current.instance);
      if (line) holdLine(line);
    }

    window.addEventListener("resize", keepLine);
    return () => window.removeEventListener("resize", keepLine);
  }, [holdLine, lineToKeep, surfaceRef, virtualizer]);

  return { metrics, onPostRender, revealLine };
}

function isVirtualized(
  instance: FileDiff<SurfaceAnnotationMetadata>
): instance is VirtualizedFileDiff<SurfaceAnnotationMetadata> {
  return instance instanceof VirtualizedFileDiff;
}

/**
 * The first line below the visible edge, unless the edge is above the code. A line that
 * only a part of a pixel cuts off counts too.
 */
function readTopLine(
  instance: RenderedDiff["instance"],
  edge: number
): HeldLine | undefined {
  // The list does not count the space above the first row.
  const top =
    edge > 0
      ? instance.getNumericScrollAnchor(edge - surfaceCodePaddingTopPx - 1)
      : undefined;
  return top
    ? {
        instance,
        offset: top.top - edge,
        target: { line: top.lineNumber, side: top.side ?? "additions" }
      }
    : undefined;
}

/** The height at the top of the page that the host covers, for example with a bar. */
function topInset(surface: HTMLElement): number {
  return Number.parseFloat(getComputedStyle(surface).scrollPaddingTop) || 0;
}

/** Where the diff starts inside the scrolled content, below the file header and notice. */
function diffTop(surface: HTMLElement, node: HTMLElement): number {
  return (
    node.getBoundingClientRect().top -
    surface.getBoundingClientRect().top +
    surface.scrollTop
  );
}
