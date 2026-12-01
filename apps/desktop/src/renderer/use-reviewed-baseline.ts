import { useEffect, useState } from "react";

type BaselineState = {
  readonly key: string;
  readonly value: ReviewedBaselineView | null;
};

// Reads the saved text of the selected file while enabled. Undefined while loading
// or disabled, null when there is none or the read failed. An answer for an older
// request is ignored.
export function useReviewedBaseline(request: {
  readonly diffHash: string;
  readonly enabled: boolean;
  readonly expectedReviewTargetId: string;
  readonly path: string;
  readonly previousPath?: string;
  readonly projectId: string;
}): ReviewedBaselineView | null | undefined {
  const { diffHash, enabled, expectedReviewTargetId, path, previousPath, projectId } =
    request;
  const key = JSON.stringify([projectId, expectedReviewTargetId, path, diffHash]);
  const [state, setState] = useState<BaselineState>();

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const settle = (value: ReviewedBaselineView | null) => {
      if (current) setState({ key, value });
    };
    window.difftray
      .loadReviewedBaseline({
        diffHash,
        expectedReviewTargetId,
        path,
        ...(previousPath ? { previousPath } : {}),
        projectId
      })
      .then(settle, () => {
        settle(null);
      });
    return () => {
      current = false;
    };
  }, [diffHash, enabled, expectedReviewTargetId, key, path, previousPath, projectId]);

  return enabled && state?.key === key ? state.value : undefined;
}
