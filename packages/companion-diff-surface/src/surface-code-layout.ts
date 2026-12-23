import {
  VirtualizedFileDiff,
  type FileDiff,
  type VirtualFileMetrics,
  type Virtualizer
} from "@pierre/diffs";
import type { FileDiffOptions } from "@pierre/diffs/react";
import { useCallback, useLayoutEffect, useMemo, useRef } from "react";

import type { DiffSurfaceScrollTarget } from "./surface-bridge.js";
import {
  surfaceVirtualFileMetrics,
  type SurfaceAnnotationMetadata
} from "./surface-pierre-renderer.js";

type SurfaceFileDiffOptions = FileDiffOptions<SurfaceAnnotationMetadata, undefined>;

type RenderedDiff = {
  readonly instance: VirtualizedFileDiff<SurfaceAnnotationMetadata>;
  readonly node: HTMLElement;
};

/** Keeps the virtual list in step with the code size and finds lines in it. */
export function useSurfaceCodeLayout(
  surfaceRef: React.RefObject<HTMLElement | null>,
  virtualizer: Virtualizer,
  fontSizePx: number
): {
  readonly metrics: VirtualFileMetrics;
  readonly onPostRender: NonNullable<SurfaceFileDiffOptions["onPostRender"]>;
  readonly revealLine: (target: DiffSurfaceScrollTarget) => () => void;
} {
  const metrics = useMemo(() => surfaceVirtualFileMetrics(fontSizePx), [fontSizePx]);
  const appliedMetrics = useRef(metrics);
  const rendered = useRef<RenderedDiff | null>(null);

  const onPostRender = useCallback<NonNullable<SurfaceFileDiffOptions["onPostRender"]>>(
    (node, instance, phase) => {
      rendered.current =
        phase !== "unmount" && isVirtualized(instance) ? { instance, node } : null;
    },
    []
  );

  // Read while the page still has the old size. With the new style in the page, the
  // browser may already have moved the scroll position of a file that got shorter.
  const topLine =
    appliedMetrics.current === metrics
      ? undefined
      : readTopLine(surfaceRef.current, rendered.current);

  /**
   * Keeps a line at an offset in the viewport while the list replaces its estimated
   * heights with measured ones. Another diff ends it, and so does a reader who scrolls.
   * Returns the function that stops it.
   */
  const holdLine = useCallback(
    (
      { line, side }: DiffSurfaceScrollTarget,
      offset: (surface: HTMLElement, lineHeight: number) => number
    ) => {
      const surface = surfaceRef.current;
      const instance = rendered.current?.instance;
      const reader = new AbortController();
      let frameId: number | undefined;
      let frames = 0;

      function stop(): void {
        reader.abort();
        if (frameId !== undefined) window.cancelAnimationFrame(frameId);
      }

      function place(): void {
        if (!surface || !instance || rendered.current?.instance !== instance) {
          stop();
          return;
        }
        const position = instance.getLinePosition(line, side);
        if (position) {
          const top =
            diffTop(surface, rendered.current.node) +
            position.top -
            offset(surface, position.height);
          const lastTop = surface.scrollHeight - surface.clientHeight;
          if (Math.abs(Math.max(0, Math.min(top, lastTop)) - surface.scrollTop) >= 1) {
            // The list remembers the scroll position and the height of the page. It
            // renders the wrong lines, or none, if it is not told that both changed.
            virtualizer.markDOMDirty();
            virtualizer.scrollTo({ behavior: "instant", top });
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
      place();
      return stop;
    },
    [surfaceRef, virtualizer]
  );

  const revealLine = useCallback(
    (target: DiffSurfaceScrollTarget) =>
      holdLine(target, (surface, height) => (surface.clientHeight - height) / 2),
    [holdLine]
  );

  // The diff component reads its metrics only when it mounts, so the mounted instance
  // gets the new ones here.
  useLayoutEffect(() => {
    if (appliedMetrics.current === metrics) return undefined;
    appliedMetrics.current = metrics;
    const instance = rendered.current?.instance;
    if (!instance) return undefined;
    instance.setMetrics(metrics);
    instance.rerender();
    if (topLine?.instance !== instance) return undefined;
    return holdLine(topLine.target, () => topLine.offset);
  }, [holdLine, metrics]);

  return { metrics, onPostRender, revealLine };
}

function isVirtualized(
  instance: FileDiff<SurfaceAnnotationMetadata>
): instance is VirtualizedFileDiff<SurfaceAnnotationMetadata> {
  return instance instanceof VirtualizedFileDiff;
}

/** The first visible line, unless the reader sees the start of the file. */
function readTopLine(
  surface: HTMLElement | null,
  rendered: RenderedDiff | null
):
  | {
      readonly instance: RenderedDiff["instance"];
      readonly offset: number;
      readonly target: DiffSurfaceScrollTarget;
    }
  | undefined {
  if (!surface || !rendered) return undefined;
  const { instance, node } = rendered;
  const viewportTop = surface.scrollTop - diffTop(surface, node);
  const top = viewportTop > 0 ? instance.getNumericScrollAnchor(viewportTop) : undefined;
  return top
    ? {
        instance,
        offset: top.top - viewportTop,
        target: { line: top.lineNumber, side: top.side ?? "additions" }
      }
    : undefined;
}

/** Where the diff starts inside the scrolled content, below the file header and notice. */
function diffTop(surface: HTMLElement, node: HTMLElement): number {
  return (
    node.getBoundingClientRect().top -
    surface.getBoundingClientRect().top +
    surface.scrollTop
  );
}
