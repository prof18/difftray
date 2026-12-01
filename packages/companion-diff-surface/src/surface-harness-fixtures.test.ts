import { addedLineRanges } from "@difftray/rendered-view";
import { describe, expect, it } from "vitest";

import { parseHostMessage, type DiffSurfaceHostMessage } from "./surface-bridge.js";
import {
  createDiffSurfaceHarnessActions,
  createLargeFixturePatch,
  createRangeFixtureShowFileMessage,
  harnessXssFixtureText
} from "./surface-harness-fixtures.js";

function actionMessage(label: string): DiffSurfaceHostMessage {
  const action = createDiffSurfaceHarnessActions().find(
    (candidate) => candidate.label === label
  );
  if (action === undefined) throw new Error(`Missing harness action ${label}`);
  return action.message;
}

describe("rendered view harness fixtures", () => {
  it("adds the four rendered view actions", () => {
    const labels = createDiffSurfaceHarnessActions().map((action) => action.label);
    for (const label of [
      "Show Markdown file",
      "Show HTML file",
      "Rendered view",
      "Diff view"
    ]) {
      expect(labels).toContain(label);
    }
  });

  it("shows a modified Markdown file", () => {
    const message = actionMessage("Show Markdown file");
    if (message.kind !== "show_file") throw new Error("Expected show_file");
    expect(message.path).toBe("docs/harness-plan.md");
    expect(message.status).toBe("modified");
    expect(message.newText?.split("\n")).toHaveLength(11);
    expect(message.newText?.endsWith("\n")).toBe(true);
    expect(message.oldText?.split("\n")).toHaveLength(7);
    expect(addedLineRanges(message.patch)).toEqual([
      { end: 3, start: 3 },
      { end: 10, start: 7 }
    ]);
  });

  it("puts one comment on the Markdown fixture's intro paragraph", () => {
    const message = actionMessage("Show Markdown file");
    if (message.kind !== "show_file") throw new Error("Expected show_file");
    expect(message.comments).toHaveLength(1);
    expect(message.comments[0]).toMatchObject({
      id: "harness-markdown-comment",
      lineEnd: 3,
      lineStart: 3,
      side: "additions"
    });
  });

  it("shows an added hostile HTML file", () => {
    const message = actionMessage("Show HTML file");
    if (message.kind !== "show_file") throw new Error("Expected show_file");
    expect(message.path).toBe("plan/harness-plan.html");
    expect(message.status).toBe("added");
    expect(message.oldText).toBeUndefined();
    expect(message.newText).toContain("hostile.invalid");
    expect(message.newText).toContain("SCRIPT RAN");
  });

  it("switches the view mode", () => {
    expect(actionMessage("Rendered view")).toEqual({
      kind: "set_view_mode",
      viewMode: "rendered"
    });
    expect(actionMessage("Diff view")).toEqual({
      kind: "set_view_mode",
      viewMode: "diff"
    });
  });
});

describe("diff surface browser harness fixtures", () => {
  it("covers every host message kind with strict parser-compatible actions", () => {
    const actions = createDiffSurfaceHarnessActions();
    const expectedKinds = [
      "init",
      "init",
      "init",
      "set_comments",
      "set_diff_mode",
      "set_draft",
      "set_ignore_whitespace",
      "set_ignore_whitespace",
      "set_view_mode",
      "set_view_mode",
      "show_file",
      "show_file",
      "show_file",
      "show_file",
      "show_file",
      "show_file"
    ] satisfies readonly DiffSurfaceHostMessage["kind"][];

    expect(actions.map((action) => action.message.kind).sort()).toEqual(expectedKinds);

    for (const action of actions) {
      expect(parseHostMessage(action.message)).toEqual(action.message);
    }
  });

  it("offers the fixture file in read-only mode", () => {
    const readOnly = createDiffSurfaceHarnessActions().find(
      (action) => action.label === "Show read-only file"
    );

    expect(readOnly?.message).toMatchObject({ kind: "show_file", readOnly: true });
  });

  it("keeps xss fixture payload inert and available to the patch renderer", () => {
    const actions = createDiffSurfaceHarnessActions();
    const showFile = actions.find((action) => action.message.kind === "show_file");

    if (!showFile || showFile.message.kind !== "show_file") {
      throw new Error("Missing show_file harness action");
    }

    expect(showFile.message.patch).toContain(harnessXssFixtureText);
    expect(showFile.message.newText).toContain(harnessXssFixtureText);
  });

  it("carries a long hostile agent creator followed by a human edit at the same location", () => {
    const action = createDiffSurfaceHarnessActions().find(
      (item) => item.label === "Set comments"
    );
    expect(action?.message).toMatchObject({
      kind: "set_comments",
      comments: [
        {
          id: "harness-comment-1",
          lineStart: 4,
          lineEnd: 4,
          createdBy: { kind: "agent" },
          lastEditedBy: { kind: "human" }
        }
      ]
    });
    if (action?.message.kind !== "set_comments")
      throw new Error("Missing comment action");
    const actor = action.message.comments[0]?.createdBy;
    expect(actor?.kind).toBe("agent");
    if (actor?.kind === "agent") {
      expect(actor.name).toContain("<img src=x onerror=");
      expect(actor.name.length).toBeGreaterThan(80);
    }
  });

  it("includes a large-fixture scroll target for browser proof", () => {
    const actions = createDiffSurfaceHarnessActions();
    const showAtLine = actions.find(
      (action) => action.label === "Load 5k patch at line 4800"
    );

    expect(showAtLine?.message).toMatchObject({
      kind: "show_file",
      scrollTo: { line: 4_800, side: "additions" }
    });
  });

  it("creates a deterministic mixed range fixture with long wrapped text", () => {
    const message = createRangeFixtureShowFileMessage();

    expect(message).toMatchObject({
      diffHash: "harness-range-fixture",
      kind: "show_file",
      path: "src/range-fixture.ts"
    });
    expect(message.patch).toContain("-  const legacyLabel");
    expect(message.patch).toContain("+  const hostileLabel");
    expect(message.patch).toContain(" // Keep this context line stable");
    expect(message.newText).toContain("deliberately long replacement label");
  });

  it("creates a 5000-line fixture patch for manual browser performance checks", () => {
    const patch = createLargeFixturePatch({ changedLines: 5_000 });

    expect(patch).toContain("diff --git a/src/large-fixture.ts b/src/large-fixture.ts");
    expect(
      patch.split("\n").filter((line) => line.startsWith("+export const value"))
    ).toHaveLength(5_000);
  });
});
