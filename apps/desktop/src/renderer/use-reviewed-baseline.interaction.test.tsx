/** @vitest-environment jsdom */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useReviewedBaseline } from "./use-reviewed-baseline.js";

type Request = Parameters<typeof useReviewedBaseline>[0];

const view = {
  baseChanged: false,
  reviewedDiffHash: "h0",
  text: "reviewed\n"
} satisfies ReviewedBaselineView;

describe("useReviewedBaseline", () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: ReviewedBaselineView | null | undefined;
  let loadReviewedBaseline: ReturnType<
    typeof vi.fn<
      (input: LoadReviewedBaselineInput) => Promise<ReviewedBaselineView | null>
    >
  >;

  function Probe({ request }: { readonly request: Request }) {
    latest = useReviewedBaseline(request);
    return null;
  }

  function render(request: Request): void {
    act(() => {
      root.render(<Probe request={request} />);
    });
  }

  function request(overrides: Partial<Request> = {}): Request {
    return {
      diffHash: "h1",
      enabled: true,
      expectedReviewTargetId: "target-1",
      path: "a.txt",
      projectId: "project-1",
      ...overrides
    };
  }

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
      true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    latest = undefined;
    loadReviewedBaseline = vi.fn(() =>
      Promise.resolve<ReviewedBaselineView | null>(view)
    );
    Object.defineProperty(window, "difftray", {
      configurable: true,
      value: { loadReviewedBaseline }
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("does nothing while disabled", () => {
    render(request({ enabled: false }));

    expect(latest).toBeUndefined();
    expect(loadReviewedBaseline).not.toHaveBeenCalled();
  });

  it("returns the saved text once the read settles", async () => {
    render(request({ previousPath: "old.txt" }));
    expect(latest).toBeUndefined();

    await act(async () => {
      await Promise.resolve();
    });

    expect(latest).toEqual(view);
    expect(loadReviewedBaseline).toHaveBeenCalledWith({
      diffHash: "h1",
      expectedReviewTargetId: "target-1",
      path: "a.txt",
      previousPath: "old.txt",
      projectId: "project-1"
    });
  });

  it("returns null when the read answers null or fails", async () => {
    loadReviewedBaseline.mockResolvedValueOnce(null);
    render(request());
    await act(async () => {
      await Promise.resolve();
    });
    expect(latest).toBeNull();

    loadReviewedBaseline.mockRejectedValueOnce(new Error("ipc failed"));
    render(request({ path: "b.txt" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(latest).toBeNull();
  });

  it("ignores a late answer for the previous path", async () => {
    let resolveFirst: (value: ReviewedBaselineView | null) => void = () => undefined;
    loadReviewedBaseline.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    );
    loadReviewedBaseline.mockImplementationOnce(() => new Promise(() => undefined));
    render(request({ path: "a.txt" }));
    render(request({ path: "b.txt" }));

    await act(async () => {
      resolveFirst(view);
      await Promise.resolve();
    });

    expect(latest).toBeUndefined();
  });
});
