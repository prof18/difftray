import { describe, expect, it } from "vitest";

import {
  companionFileDiffResponse,
  displayedFileDiffContent
} from "./file-diff-response.js";

const content = {
  additions: 1,
  deletions: 0,
  patch: "@@ -0,0 +1 @@\n+a\n",
  path: "a.txt",
  status: "added" as const
};

describe("file diff responses", () => {
  it("builds the companion response from exactly content, contentKind and diffHash", () => {
    const response = companionFileDiffResponse(
      {
        content,
        contentKind: "text",
        diffHash: "loaded-hash",
        reviewTargetId: "target-a"
      },
      { diffHash: "workspace-hash" }
    );

    expect(Object.keys(response).sort()).toEqual(["content", "contentKind", "diffHash"]);
    expect(response).toEqual({
      content,
      contentKind: "text",
      diffHash: "workspace-hash"
    });
  });

  it("answers null when the selection moved to B while the renderer still shows A", () => {
    const loadedForB = {
      content,
      contentKind: "text" as const,
      diffHash: "hash",
      reviewTargetId: "target-b"
    };

    expect(displayedFileDiffContent(loadedForB, "target-a")).toBeNull();
    expect(displayedFileDiffContent(loadedForB, "target-b")).toBe(content);
    expect(displayedFileDiffContent(loadedForB, undefined)).toBe(content);
    expect(displayedFileDiffContent(null, "target-a")).toBeNull();
  });
});
