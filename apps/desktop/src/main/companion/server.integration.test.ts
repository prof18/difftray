import { execFile } from "node:child_process";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import {
  calculateProgress,
  createReviewNoteScopeId,
  createReviewTargetId,
  formatReviewCommentsReport,
  resolveReviewStates
} from "@difftray/core";
import {
  ATTRIBUTION_CAPABILITY,
  COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES,
  COMPANION_PROTOCOL_VERSION,
  openEnvelope,
  sealEnvelope,
  type EncryptedEnvelope,
  type EnvelopeResponsePlain
} from "@difftray/companion-protocol";
import { loadWorkingTreeDiffSummaries, loadWorkingTreeFileDiff } from "@difftray/git";
import { openStorage, type DifftrayStorage, type ProjectRecord } from "@difftray/storage";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WebSocket, type RawData } from "ws";

import { createCompanionApi, type CompanionDeps } from "./api.js";
import {
  createCompanionAuthManager,
  createCompanionEnvelopeVerifier,
  getOrCreateCompanionServerIdentity
} from "./auth.js";
import { createCompanionServer } from "./server.js";
import { listCarryOverMarks, reviewMarkLineageFields } from "../review-mark-lineage.js";
import { reviewWorkspaceView } from "../project-workspace-view.js";
import {
  commentReportContext,
  fileDiffFromGit,
  patchForDiff,
  projectView,
  reviewCommentView,
  reviewFileCommentView,
  reviewNoteView,
  reviewTargetFromGit,
  reviewTargetLabel,
  summarizePatch
} from "../view-models.js";

const execFileAsync = promisify(execFile);
const tempRoots: string[] = [];
const devicePublicKey = "VxR2nRFr92Q2rnS8eT0sMK0ZA8WaxSc4BcfiaYtBDDY";
const deviceSecretKey = "ZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5_gIGCg4Q";
let requestCounter = 0;

afterEach(async () => {
  const roots = tempRoots.splice(0);

  await Promise.all(roots.map((root) => rm(root, { force: true, recursive: true })));
});

describe("companion server integration", () => {
  it.each([false, true])(
    "projects every encrypted feedback response for attribution capability=%s",
    async (supportsAttribution) => {
      const { cleanup, deps, identity, pairSecret, project } =
        await createIntegrationHarness();
      const server = createCompanionServer(deps);
      const actor = { kind: "agent" as const, name: "Codex", runId: "integration-run" };
      try {
        const { port } = await server.start(0);
        const baseUrl = `http://127.0.0.1:${port}`;
        await boxedPairRequest({
          baseUrl,
          serverPublicKey: identity.serverPublicKey,
          body: {
            deviceId: "device-1",
            deviceName: "Integration Phone",
            devicePublicKey,
            platform: "ios",
            protocolVersion: COMPANION_PROTOCOL_VERSION,
            secret: pairSecret
          }
        });
        const workspace = await deps.loadWorkspaceView(project.id);
        const file = readWorkspaceFile(workspace, "tracked.txt");
        const noteScopeId = createReviewNoteScopeId({
          kind: "working_tree",
          projectId: project.id,
          headSha: workspace.reviewTarget.headSha,
          ...(workspace.reviewTarget.headRefName
            ? { headRefName: workspace.reviewTarget.headRefName }
            : {})
        });
        const receipt = deps.storage.applyAgentFeedbackBatch({
          actor,
          requestId: "integration-batch",
          payloadHash: "integration-payload",
          projectId: project.id,
          reviewTargetId: workspace.reviewTarget.id,
          noteScopeId,
          items: [
            {
              kind: "line",
              path: file.path,
              diffHash: file.diffHash,
              side: "additions",
              lineStart: 1,
              lineEnd: 1,
              body: "Agent line"
            },
            {
              kind: "file",
              path: file.path,
              diffHash: file.diffHash,
              body: "Agent file"
            },
            {
              kind: "overall",
              body: "Agent note",
              expectedNoteVersion: deps.storage.getReviewNoteSnapshot(noteScopeId).token
            }
          ]
        });
        const capabilities = [
          COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES,
          ...(supportsAttribution ? [ATTRIBUTION_CAPABILITY] : [])
        ];
        const request = async (route: string, logicalMethod = "GET", body?: unknown) => {
          const response = await encryptedRequest({
            baseUrl,
            serverPublicKey: identity.serverPublicKey,
            capabilities,
            path: route,
            logicalMethod,
            ...(body === undefined ? {} : { body })
          });
          expect(response.plain.status).toBe(200);
          if (!supportsAttribution) assertNoAttribution(response.plain.body);
          return response.plain.body as Record<string, unknown>;
        };
        const assertComment = (value: unknown, creator: unknown, editor: unknown) => {
          if (supportsAttribution)
            expect(value).toMatchObject({ createdBy: creator, lastEditedBy: editor });
          else {
            assertNoAttribution(value);
            const comment = value as Record<string, unknown>;
            const keys = ["body", "createdAt", "diffHash", "id", "path", "updatedAt"];
            if ("side" in comment) keys.push("side", "lineStart", "lineEnd");
            expect(Object.keys(comment).sort()).toEqual(keys.sort());
          }
        };
        const assertNote = (value: unknown, editor: unknown) => {
          if (supportsAttribution)
            expect(value).toMatchObject({
              lastEditedBy: editor,
              noteVersion: expect.any(String)
            });
          else {
            assertNoAttribution(value);
            const note = value as Record<string, unknown>;
            const keys = ["body", "createdAt", "updatedAt"];
            if ("dismissedAt" in note) keys.push("dismissedAt");
            expect(Object.keys(note).sort()).toEqual(keys.sort());
          }
        };
        const projectRoute = `/companion/v1/projects/${project.id}`;
        const getWorkspace = readWorkspace(await request(`${projectRoute}/workspace`));
        if (supportsAttribution)
          expect(getWorkspace).toHaveProperty("noteVersion", receipt.noteVersion);
        assertComment(getWorkspace.comments[0], actor, actor);
        assertComment(getWorkspace.fileComments?.[0], actor, actor);
        assertNote(getWorkspace.reviewNote, actor);
        const listed = await request(`${projectRoute}/comments`);
        assertComment((listed.comments as unknown[])[0], actor, actor);
        const target = { reviewTargetId: workspace.reviewTarget.id };
        const human = { kind: "human" };
        for (const attempt of [
          {
            route: `${projectRoute}/comments`,
            method: "POST",
            body: {
              ...target,
              path: file.path,
              diffHash: file.diffHash,
              side: "additions",
              lineStart: 1,
              lineEnd: 1,
              body: "Forged line",
              createdBy: actor
            }
          },
          {
            route: `/companion/v1/comments/${receipt.itemIds[0]}`,
            method: "PATCH",
            body: { body: "Forged edit", lastEditedBy: actor }
          },
          {
            route: `${projectRoute}/file-comments`,
            method: "POST",
            body: {
              ...target,
              path: file.path,
              diffHash: file.diffHash,
              body: "Forged file",
              createdBy: actor
            }
          },
          {
            route: `/companion/v1/file-comments/${receipt.itemIds[1]}`,
            method: "PATCH",
            body: { body: "Forged edit", lastEditedBy: actor }
          },
          {
            route: `${projectRoute}/review-note`,
            method: "POST",
            body: { ...target, body: "Forged note", lastEditedBy: actor }
          }
        ]) {
          const rejected = await encryptedRequest({
            baseUrl,
            serverPublicKey: identity.serverPublicKey,
            capabilities,
            path: attempt.route,
            logicalMethod: attempt.method,
            body: attempt.body
          });
          expect(rejected.plain.status).toBe(400);
          expect(rejected.plain.body).toMatchObject({ error: { code: "bad_request" } });
        }
        expect(deps.storage.listReviewComments(workspace.reviewTarget.id)).toHaveLength(
          1
        );
        expect(
          deps.storage.listReviewFileComments(workspace.reviewTarget.id)
        ).toHaveLength(1);
        expect(deps.storage.getReviewNoteSnapshot(noteScopeId).token).toBe(
          receipt.noteVersion
        );
        const createdLine = await request(`${projectRoute}/comments`, "POST", {
          ...target,
          path: file.path,
          diffHash: file.diffHash,
          side: "additions",
          lineStart: 1,
          lineEnd: 1,
          body: "Human line"
        });
        assertComment(createdLine.comment, human, human);
        const updatedLine = await request(
          `/companion/v1/comments/${receipt.itemIds[0]}`,
          "PATCH",
          { body: "Human edited agent line" }
        );
        assertComment(updatedLine.comment, actor, human);
        const createdFile = await request(`${projectRoute}/file-comments`, "POST", {
          ...target,
          path: file.path,
          diffHash: file.diffHash,
          body: "Human file"
        });
        assertComment(createdFile.fileComment, human, human);
        const updatedFile = await request(
          `/companion/v1/file-comments/${receipt.itemIds[1]}`,
          "PATCH",
          { body: "Human edited agent file" }
        );
        assertComment(updatedFile.fileComment, actor, human);
        const saved = await request(`${projectRoute}/review-note`, "POST", {
          ...target,
          body: "Human note"
        });
        assertNote(saved.reviewNote, human);
        const dismissed = await request(`${projectRoute}/review-note/dismissal`, "POST", {
          ...target,
          dismissed: true
        });
        assertNote(dismissed.reviewNote, human);
        expect(dismissed.reviewNote).toHaveProperty("dismissedAt");
        const restored = await request(`${projectRoute}/review-note/dismissal`, "POST", {
          ...target,
          dismissed: false
        });
        assertNote(restored.reviewNote, human);
        expect(restored.reviewNote).not.toHaveProperty("dismissedAt");
        const report = await request(`${projectRoute}/comments/report`);
        expect(Object.keys(report)).toEqual(["report"]);
        expect(report.report).toContain("Human edited agent line");
      } finally {
        await server.stop();
        cleanup();
      }
    },
    15_000
  );

  it("covers pairing, encrypted API operations, comments, report, and websocket mutation events", async () => {
    const { cleanup, deps, identity, pairSecret, project, setMutationListener } =
      await createIntegrationHarness();
    const server = createCompanionServer(deps);

    try {
      const { port } = await server.start(0);
      const baseUrl = `http://127.0.0.1:${port}`;
      setMutationListener((projectId, reason) => {
        server.broadcast({ kind: "workspace_changed", projectId, reason });
      });

      const handshake = await fetch(`${baseUrl}/companion/v1/handshake`);
      await expect(handshake.json()).resolves.toMatchObject({
        protocolVersion: COMPANION_PROTOCOL_VERSION,
        serverName: "Integration Mac",
        serverPublicKey: identity.serverPublicKey
      });

      const pairResponse = await boxedPairRequest({
        baseUrl,
        body: {
          deviceId: "device-1",
          deviceName: "Integration Phone",
          devicePublicKey,
          platform: "ios",
          protocolVersion: COMPANION_PROTOCOL_VERSION,
          secret: pairSecret
        },
        serverPublicKey: identity.serverPublicKey
      });
      expect(pairResponse.body).toMatchObject({ status: "approved" });

      const codePairing = deps.companionAuth.startPairing();
      const codePairResponse = await boxedPairRequest({
        baseUrl,
        body: {
          code: codePairing.code,
          deviceId: "device-1",
          deviceName: "Integration Phone",
          devicePublicKey,
          platform: "ios",
          protocolVersion: COMPANION_PROTOCOL_VERSION
        },
        serverPublicKey: identity.serverPublicKey
      });
      expect(codePairResponse.wireStatus).toBe(202);
      expect(codePairResponse.body).toMatchObject({ status: "pending" });
      const pairRequestId = readPairRequestId(codePairResponse.body);
      expect(deps.companionAuth.approvePairRequest(pairRequestId)).toMatchObject({
        status: "approved"
      });

      const projects = await encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: "/companion/v1/projects",
        serverPublicKey: identity.serverPublicKey
      });
      expect(projects.plain.status).toBe(200);
      expect(projects.plain.body).toMatchObject({
        projects: [expect.objectContaining({ id: project.id, name: project.name })]
      });

      const workspace = await encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: `/companion/v1/projects/${project.id}/workspace`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(workspace.plain.status).toBe(200);
      const workspaceView = readWorkspace(workspace.plain.body);
      expect(workspaceView.project).toMatchObject({ id: project.id });
      expect(workspaceView.files).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ path: "binary.dat", status: "modified" }),
          expect.objectContaining({
            path: "renamed-new.txt",
            previousPath: "renamed-old.txt",
            status: "renamed"
          }),
          expect.objectContaining({ path: "tracked.txt", status: "modified" })
        ])
      );

      const binaryDiff = await encryptedRequest({
        baseUrl,
        body: { path: "binary.dat" },
        logicalMethod: "GET",
        path: `/companion/v1/projects/${project.id}/files/diff`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(binaryDiff.plain.status).toBe(200);
      expect(binaryDiff.plain.body).toMatchObject({
        content: expect.objectContaining({ path: "binary.dat", status: "modified" }),
        contentKind: "binary"
      });

      const renamedFile = readWorkspaceFile(workspaceView, "renamed-new.txt");
      const renamedDiff = await encryptedRequest({
        baseUrl,
        body: { path: "renamed-new.txt" },
        logicalMethod: "GET",
        path: `/companion/v1/projects/${project.id}/files/diff`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(renamedDiff.plain.status).toBe(200);
      expect(renamedDiff.plain.body).toMatchObject({
        content: expect.objectContaining({ path: "renamed-new.txt", status: "renamed" }),
        contentKind: "text",
        diffHash: renamedFile.diffHash
      });

      const trackedFile = readWorkspaceFile(workspaceView, "tracked.txt");
      const markResult = await encryptedRequest({
        baseUrl,
        body: {
          displayedDiffHash: trackedFile.diffHash,
          path: trackedFile.path,
          reviewTargetId: workspaceView.reviewTarget.id
        },
        logicalMethod: "POST",
        path: `/companion/v1/projects/${project.id}/reviews/mark`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(markResult.plain.status).toBe(200);
      expect(markResult.plain.body).toMatchObject({
        marked: true,
        workspaceSummary: {
          files: expect.arrayContaining([
            expect.objectContaining({ path: "tracked.txt", reviewed: true })
          ])
        }
      });

      await writeFile(path.join(project.path, "unrelated.txt"), "unrelated\n");
      await git(project.path, "add", "unrelated.txt");
      await git(project.path, "commit", "-m", "unrelated");
      const committedWorkspace = await encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: `/companion/v1/projects/${project.id}/workspace`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(committedWorkspace.plain.status).toBe(200);
      const committedView = readWorkspace(committedWorkspace.plain.body);
      expect(committedView.reviewTarget.id).not.toBe(workspaceView.reviewTarget.id);
      const carriedFile = readWorkspaceFile(committedView, "tracked.txt");
      expect(carriedFile).toMatchObject({ reviewed: true });

      const unmarkResult = await encryptedRequest({
        baseUrl,
        body: {
          displayedDiffHash: carriedFile.diffHash,
          path: carriedFile.path,
          reviewTargetId: committedView.reviewTarget.id
        },
        logicalMethod: "POST",
        path: `/companion/v1/projects/${project.id}/reviews/unmark`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(unmarkResult.plain.status).toBe(200);

      const unmarkedWorkspace = await encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: `/companion/v1/projects/${project.id}/workspace`,
        serverPublicKey: identity.serverPublicKey
      });
      const unmarkedView = readWorkspace(unmarkedWorkspace.plain.body);
      const unmarkedFile = readWorkspaceFile(unmarkedView, "tracked.txt");
      expect(unmarkedFile).toMatchObject({ reviewed: false });

      await writeFile(path.join(project.path, "tracked.txt"), "changed again\n");
      const staleMark = await encryptedRequest({
        baseUrl,
        body: {
          displayedDiffHash: unmarkedFile.diffHash,
          path: unmarkedFile.path,
          reviewTargetId: unmarkedView.reviewTarget.id
        },
        logicalMethod: "POST",
        path: `/companion/v1/projects/${project.id}/reviews/mark`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(staleMark.wireStatus).toBe(409);
      expect(staleMark.plain.status).toBe(409);
      expect(staleMark.plain.body).toMatchObject({
        error: { code: "stale_diff", protocolVersion: COMPANION_PROTOCOL_VERSION }
      });

      const socket = await authenticatedSocket(baseUrl, identity.serverPublicKey);
      const hello = await waitForSocketMessage(socket);
      expect(openServerEventEnvelope(hello, identity.serverPublicKey)).toMatchObject({
        kind: "hello",
        protocolVersion: COMPANION_PROTOCOL_VERSION
      });

      const reloadedWorkspace = await encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: `/companion/v1/projects/${project.id}/workspace`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(reloadedWorkspace.plain.status).toBe(200);
      const workspaceAfterStale = readWorkspace(reloadedWorkspace.plain.body);
      const currentTrackedFile = readWorkspaceFile(workspaceAfterStale, "tracked.txt");
      const eventMessage = waitForSocketMessage(socket);
      const createComment = await encryptedRequest({
        baseUrl,
        body: {
          body: "Please revisit this line.",
          diffHash: currentTrackedFile.diffHash,
          lineEnd: 1,
          lineStart: 1,
          path: currentTrackedFile.path,
          reviewTargetId: workspaceAfterStale.reviewTarget.id,
          side: "additions"
        },
        logicalMethod: "POST",
        path: `/companion/v1/projects/${project.id}/comments`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(createComment.plain.status).toBe(200);
      const comment = readComment(createComment.plain.body);
      expect(comment).toMatchObject({
        body: "Please revisit this line.",
        path: "tracked.txt",
        side: "additions"
      });

      const event = await eventMessage;
      expect(event).not.toContain("workspace_changed");
      expect(openServerEventEnvelope(event, identity.serverPublicKey)).toEqual({
        kind: "workspace_changed",
        projectId: project.id,
        reason: "comments"
      });

      const comments = await encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: `/companion/v1/projects/${project.id}/comments`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(comments.plain.status).toBe(200);
      expect(comments.plain.body).toMatchObject({
        comments: [expect.objectContaining({ id: comment.id })]
      });

      const updateComment = await encryptedRequest({
        baseUrl,
        body: { body: "Updated integration comment." },
        logicalMethod: "PATCH",
        path: `/companion/v1/comments/${comment.id}`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(updateComment.plain.status).toBe(200);
      expect(updateComment.plain.body).toMatchObject({
        comment: expect.objectContaining({
          body: "Updated integration comment.",
          id: comment.id
        })
      });

      const report = await encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: `/companion/v1/projects/${project.id}/comments/report`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(report.plain.status).toBe(200);
      expect(report.plain.body).toMatchObject({
        report: expect.stringContaining("Updated integration comment.")
      });

      const deleteComment = await encryptedRequest({
        baseUrl,
        logicalMethod: "DELETE",
        path: `/companion/v1/comments/${comment.id}`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(deleteComment.plain.status).toBe(200);
      expect(deleteComment.plain.body).toEqual({ deleted: true });

      // The rendered Markdown view comments on lines that no hunk contains.
      const outsideHunkComment = await encryptedRequest({
        baseUrl,
        body: {
          body: "Outside every hunk.",
          diffHash: currentTrackedFile.diffHash,
          lineEnd: 500,
          lineStart: 500,
          path: currentTrackedFile.path,
          reviewTargetId: workspaceAfterStale.reviewTarget.id,
          side: "additions"
        },
        logicalMethod: "POST",
        path: `/companion/v1/projects/${project.id}/comments`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(outsideHunkComment.plain.status).toBe(200);
      expect(readComment(outsideHunkComment.plain.body)).toMatchObject({
        lineEnd: 500,
        lineStart: 500,
        side: "additions"
      });

      socket.close();
    } finally {
      await server.stop();
      cleanup();
    }
  }, 15_000);

  it("reports server addresses and lets an authenticated device unpair itself", async () => {
    const { cleanup, deps, identity, pairSecret } = await createIntegrationHarness();
    const listServerAddresses = vi.fn(() => [
      "192.168.178.79:48620",
      "Integration-Mac.local:48620"
    ]);
    const revokeDevice = vi.fn();
    const server = createCompanionServer({
      ...deps,
      listServerAddresses,
      revokeDevice
    });

    try {
      const { port } = await server.start(0);
      const baseUrl = `http://127.0.0.1:${port}`;
      const pairResponse = await boxedPairRequest({
        baseUrl,
        body: {
          deviceId: "device-1",
          deviceName: "Integration Phone",
          devicePublicKey,
          platform: "ios",
          protocolVersion: COMPANION_PROTOCOL_VERSION,
          secret: pairSecret
        },
        serverPublicKey: identity.serverPublicKey
      });
      expect(pairResponse.body).toMatchObject({ status: "approved" });

      const addresses = await encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: "/companion/v1/server/addresses",
        serverPublicKey: identity.serverPublicKey
      });
      expect(addresses.plain).toMatchObject({
        body: {
          addresses: ["192.168.178.79:48620", "Integration-Mac.local:48620"]
        },
        status: 200
      });
      expect(listServerAddresses).toHaveBeenCalledOnce();

      const unauthenticatedAddresses = await fetch(
        `${baseUrl}/companion/v1/server/addresses`
      );
      expect(unauthenticatedAddresses.status).toBe(401);

      const unauthenticatedUnpair = await fetch(`${baseUrl}/companion/v1/devices/self`, {
        method: "DELETE"
      });
      expect(unauthenticatedUnpair.status).toBe(401);
      expect(revokeDevice).not.toHaveBeenCalled();

      const unpair = await encryptedRequest({
        baseUrl,
        logicalMethod: "DELETE",
        path: "/companion/v1/devices/self",
        serverPublicKey: identity.serverPublicKey
      });
      expect(unpair.plain).toMatchObject({
        body: { revoked: true },
        status: 200
      });
      expect(revokeDevice).toHaveBeenCalledExactlyOnceWith("device-1");
    } finally {
      await server.stop();
      cleanup();
    }
  });

  it("seals self-unpair success before rejecting the revoked device", async () => {
    const { cleanup, deps, identity, pairSecret } = await createIntegrationHarness();
    const serverDeps = {
      ...deps,
      listServerAddresses: () => ["127.0.0.1:48620"],
      revokeDevice: (deviceId: string) => {
        deps.storage.revokeCompanionDevice(deviceId);
        server.revokeDevice(deviceId);
      }
    };
    const server = createCompanionServer(serverDeps);

    try {
      const { port } = await server.start(0);
      const baseUrl = `http://127.0.0.1:${port}`;
      const pairResponse = await boxedPairRequest({
        baseUrl,
        body: {
          deviceId: "device-1",
          deviceName: "Integration Phone",
          devicePublicKey,
          platform: "ios",
          protocolVersion: COMPANION_PROTOCOL_VERSION,
          secret: pairSecret
        },
        serverPublicKey: identity.serverPublicKey
      });
      expect(pairResponse.body).toMatchObject({ status: "approved" });

      const socket = await authenticatedSocket(baseUrl, identity.serverPublicKey);
      expect(
        openServerEventEnvelope(
          await waitForSocketMessage(socket),
          identity.serverPublicKey
        )
      ).toMatchObject({ kind: "hello" });
      const revocationEvent = waitForServerEvent(
        socket,
        identity.serverPublicKey,
        "device_revoked"
      );
      const socketClose = waitForSocketClose(socket);

      const unpair = await encryptedRequest({
        baseUrl,
        logicalMethod: "DELETE",
        path: "/companion/v1/devices/self",
        serverPublicKey: identity.serverPublicKey
      });
      expect(unpair.plain).toMatchObject({
        body: { revoked: true },
        status: 200
      });
      await expect(revocationEvent).resolves.toEqual({ kind: "device_revoked" });
      expect(await socketClose).toBe(1008);

      const rejected = await rawEncryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: "/companion/v1/server/addresses",
        serverPublicKey: identity.serverPublicKey
      });
      expect(rejected.status).toBe(401);
      await expect(rejected.json()).resolves.toMatchObject({
        error: { code: "unauthorized" }
      });
    } finally {
      await server.stop();
      cleanup();
    }
  });

  it("terminates idle authenticated sockets while pinging sockets stay connected", async () => {
    const { cleanup, deps, identity, pairSecret } = await createIntegrationHarness();
    const server = createCompanionServer(deps, {
      idleSweepIntervalMs: 50,
      idleTimeoutMs: 200
    });

    try {
      const { port } = await server.start(0);
      const baseUrl = `http://127.0.0.1:${port}`;
      const pairResponse = await boxedPairRequest({
        baseUrl,
        body: {
          deviceId: "device-1",
          deviceName: "Integration Phone",
          devicePublicKey,
          platform: "ios",
          protocolVersion: COMPANION_PROTOCOL_VERSION,
          secret: pairSecret
        },
        serverPublicKey: identity.serverPublicKey
      });
      expect(pairResponse.body).toMatchObject({ status: "approved" });

      const idleSocket = await authenticatedSocket(baseUrl, identity.serverPublicKey);
      await waitForSocketMessage(idleSocket);
      await expect(waitForSocketClose(idleSocket, 1_000)).resolves.toEqual(
        expect.any(Number)
      );

      const pingingSocket = await authenticatedSocket(baseUrl, identity.serverPublicKey);
      await waitForSocketMessage(pingingSocket);
      const pingTimer = setInterval(() => {
        sendAuthenticatedPing(pingingSocket, identity.serverPublicKey);
      }, 100);

      try {
        await new Promise((resolve) => setTimeout(resolve, 600));
        expect(pingingSocket.readyState).toBe(WebSocket.OPEN);
      } finally {
        clearInterval(pingTimer);
        pingingSocket.close();
      }
    } finally {
      await server.stop();
      cleanup();
    }
  }, 10_000);

  it("rejects unauthenticated authenticated routes and guard violations", async () => {
    const { cleanup, deps, identity, pairSecret, project } =
      await createIntegrationHarness();
    const server = createCompanionServer(deps);

    try {
      const { port } = await server.start(0);
      const baseUrl = `http://127.0.0.1:${port}`;
      const pairResponse = await boxedPairRequest({
        baseUrl,
        body: {
          deviceId: "device-1",
          deviceName: "Integration Phone",
          devicePublicKey,
          platform: "ios",
          protocolVersion: COMPANION_PROTOCOL_VERSION,
          secret: pairSecret
        },
        serverPublicKey: identity.serverPublicKey
      });
      expect(pairResponse.body).toMatchObject({ status: "approved" });

      const routes = createCompanionApi(deps).filter((route) => route.requiresAuth);
      for (const route of routes) {
        const path = concreteRoutePath(route.path, project.id);
        const response = await fetch(`${baseUrl}${path}`, {
          body: JSON.stringify({}),
          headers: { "content-type": "application/json" },
          method: "POST"
        });
        expect({
          path: route.path,
          status: response.status
        }).toEqual({
          path: route.path,
          status: 401
        });

        const tampered = await fetch(`${baseUrl}${path}`, {
          body: JSON.stringify(
            tamperedRouteEnvelope({
              logicalMethod: route.method,
              path,
              serverPublicKey: identity.serverPublicKey
            })
          ),
          headers: { "content-type": "application/x-difftray-envelope" },
          method: "POST"
        });
        expect({
          path: route.path,
          status: tampered.status
        }).toEqual({
          path: route.path,
          status: 401
        });
      }

      const badHost = await httpGetWithHost(
        baseUrl,
        "/companion/v1/handshake",
        "evil.example.test"
      );
      expect(badHost.status).toBe(403);
      expect(badHost.body).toMatchObject({
        error: { code: "forbidden", protocolVersion: COMPANION_PROTOCOL_VERSION }
      });

      const traversal = await encryptedRequest({
        baseUrl,
        body: { path: "../tracked.txt" },
        logicalMethod: "GET",
        path: `/companion/v1/projects/${project.id}/files/diff`,
        serverPublicKey: identity.serverPublicKey
      });
      expect(traversal.wireStatus).toBe(404);
      expect(traversal.plain.body).toMatchObject({
        error: { code: "not_found", protocolVersion: COMPANION_PROTOCOL_VERSION }
      });

      const oversized = await fetch(`${baseUrl}/companion/v1/pair`, {
        body: JSON.stringify({ payload: "x".repeat(260 * 1024) }),
        headers: { "content-type": "application/json" },
        method: "POST"
      });
      expect(oversized.status).toBe(413);
      await expect(oversized.json()).resolves.toMatchObject({
        error: { code: "bad_request", protocolVersion: COMPANION_PROTOCOL_VERSION }
      });

      const socket = new WebSocket(
        `${baseUrl.replace("http:", "ws:")}/companion/v1/events`
      );
      await waitForSocketOpen(socket);
      expect(await waitForSocketClose(socket)).toBe(1008);
    } finally {
      await server.stop();
      cleanup();
    }
  }, 10_000);
});

async function createIntegrationHarness(): Promise<{
  readonly cleanup: () => void;
  readonly deps: CompanionDeps;
  readonly identity: ReturnType<typeof getOrCreateCompanionServerIdentity>;
  readonly pairSecret: string;
  readonly project: ProjectRecord;
  readonly setMutationListener: (
    listener: (projectId: string, reason: "comments" | "review_state") => void
  ) => void;
}> {
  const root = await createTempRoot();
  const repo = await createFixtureRepo(root);
  const storagePath = path.join(root, "difftray.sqlite");
  const storage = openStorage(storagePath);
  const project = {
    id: "fixture-project",
    name: "Fixture Project",
    path: repo
  };

  storage.upsertProject(project);
  storage.appendProjectToTabOrder(project.id);

  const identity = getOrCreateCompanionServerIdentity({
    appVersion: "0.0.0-test",
    serverName: "Integration Mac",
    storage
  });
  const companionAuth = createCompanionAuthManager({ storage });
  const pairSecret = companionAuth.startPairing().secret;
  let mutationListener:
    ((projectId: string, reason: "comments" | "review_state") => void) | undefined;
  const deps: CompanionDeps = {
    companionAuth,
    companionEnvelope: createCompanionEnvelopeVerifier({ storage }),
    closeProject: async () => false,
    isProjectAvailable: async () => true,
    commentsReport: async (projectId) => commentsReport(storage, projectId),
    createComment: async (input) => {
      const workspace = await loadWorkspaceView(storage, input.projectId);
      const file = workspace.files.find((candidate) => candidate.path === input.path);

      if (
        !file ||
        file.diffHash !== input.diffHash ||
        workspace.reviewTarget.id !== input.reviewTargetId
      ) {
        throw new Error(`Cannot create stale integration comment: ${input.path}`);
      }

      const comment = storage.createReviewComment({
        body: input.body.trim(),
        diffHash: input.diffHash,
        lineEnd: input.lineEnd,
        lineStart: input.lineStart,
        path: input.path,
        ...(file.previousPath ? { previousPath: file.previousPath } : {}),
        projectId: input.projectId,
        reviewTargetId: input.reviewTargetId,
        side: input.side
      });
      mutationListener?.(input.projectId, "comments");

      return reviewCommentView(comment);
    },
    deleteComment: async (commentId) => {
      const deleted = storage.deleteReviewComment(commentId);
      if (deleted) {
        mutationListener?.(project.id, "comments");
      }

      return deleted;
    },
    createFileComment: async (input) =>
      reviewFileCommentView(storage.createReviewFileComment(input)),
    updateFileComment: async (input) => {
      const comment = storage.updateReviewFileComment(input.commentId, input.body.trim());
      return comment ? reviewFileCommentView(comment) : null;
    },
    deleteFileComment: async (id) => storage.deleteReviewFileComment(id),
    saveReviewNote: async (input) => {
      const workspace = await loadWorkspaceView(storage, input.projectId);
      const scopeId = createReviewNoteScopeId({
        kind: "working_tree",
        projectId: input.projectId,
        headSha: workspace.reviewTarget.headSha,
        ...(workspace.reviewTarget.headRefName
          ? { headRefName: workspace.reviewTarget.headRefName }
          : {})
      });
      return {
        ...reviewNoteView(
          storage.saveReviewNote({
            scopeId,
            projectId: input.projectId,
            body: input.body.trim()
          })
        ),
        noteVersion: storage.getReviewNoteSnapshot(scopeId).token
      };
    },
    setReviewNoteDismissed: async (input) => {
      const workspace = await loadWorkspaceView(storage, input.projectId);
      const scopeId = createReviewNoteScopeId({
        kind: "working_tree",
        projectId: input.projectId,
        headSha: workspace.reviewTarget.headSha,
        ...(workspace.reviewTarget.headRefName
          ? { headRefName: workspace.reviewTarget.headRefName }
          : {})
      });
      const note = storage.setReviewNoteDismissed(scopeId, input.dismissed);
      return note
        ? {
            ...reviewNoteView(note),
            noteVersion: storage.getReviewNoteSnapshot(scopeId).token
          }
        : null;
    },
    deleteReviewNote: async () => false,
    listBranchRefs: async () => [],
    listRecentCommits: async () => [],
    listRecentProjects: async () =>
      storage.listRecentProjects().map((record) => projectView(record)),
    listServerAddresses: () => [],
    listRepositoryCatalog: async () => [],
    listProjectWorktreeAvailability: async () => [],
    listProjectWorktrees: async () => [],
    openProjectWorktree: async () => {
      throw new Error("Worktree not found");
    },
    openRepositories: async () => ({ failures: [], openedProjects: [] }),
    setProjectWorktreeLabel: async () => {
      throw new Error("unexpected setProjectWorktreeLabel call");
    },
    loadReviewedBaseline: async () => null,
    loadFileDiff: async (projectId, pathName) =>
      loadFileDiff(storage, projectId, pathName),
    loadFileImage: async () => null,
    loadWorkspaceView: async (projectId) => loadWorkspaceView(storage, projectId),
    markReviewed: async (input) => {
      const workspace = await loadWorkspaceView(storage, input.projectId);
      const file = workspace.files.find((candidate) => candidate.path === input.path);

      if (
        !file ||
        file.diffHash !== input.displayedDiffHash ||
        workspace.reviewTarget.id !== input.reviewTargetId
      ) {
        return { stale: true, workspace };
      }

      const { reviewTarget, states } = await loadFixtureReviewState(
        storage,
        input.projectId
      );
      const state = states.find((candidate) => candidate.path === input.path);

      if (!state) {
        return { stale: true, workspace };
      }

      const result = storage.verifyAndMarkReviewed({
        ...reviewMarkLineageFields(reviewTarget, state.diff),
        currentDiffHash: file.diffHash,
        displayedDiffHash: input.displayedDiffHash,
        path: file.path,
        ...(file.previousPath ? { previousPath: file.previousPath } : {}),
        projectId: input.projectId,
        reviewTargetId: input.reviewTargetId
      });

      if (!result.marked) {
        return {
          stale: true,
          workspace: await loadWorkspaceView(storage, input.projectId)
        };
      }

      mutationListener?.(input.projectId, "review_state");

      return {
        marked: true,
        workspaceSummary: workspaceSummaryFromWorkspace(
          await loadWorkspaceView(storage, input.projectId)
        )
      };
    },
    notifyDesktopRenderer: () => undefined,
    revokeDevice: (deviceId) => storage.revokeCompanionDevice(deviceId),
    serverIdentity: () => identity,
    storage,
    unmarkReviewed: async (input) => {
      const workspace = await loadWorkspaceView(storage, input.projectId);
      const file = workspace.files.find((candidate) => candidate.path === input.path);

      if (
        !file ||
        file.diffHash !== input.displayedDiffHash ||
        workspace.reviewTarget.id !== input.reviewTargetId
      ) {
        return { stale: true, workspace };
      }

      const { reviewTarget, states } = await loadFixtureReviewState(
        storage,
        input.projectId
      );
      const state = states.find((candidate) => candidate.path === input.path);

      if (!state) {
        return { stale: true, workspace };
      }

      const result = storage.verifyAndUnmarkReviewed({
        ...reviewMarkLineageFields(reviewTarget, state.diff),
        currentDiffHash: file.diffHash,
        displayedDiffHash: input.displayedDiffHash,
        path: file.path,
        reviewTargetId: input.reviewTargetId
      });

      if (!result.unmarked) {
        return {
          stale: true,
          workspace: await loadWorkspaceView(storage, input.projectId)
        };
      }

      mutationListener?.(input.projectId, "review_state");

      return {
        unmarked: true,
        workspaceSummary: workspaceSummaryFromWorkspace(
          await loadWorkspaceView(storage, input.projectId)
        )
      };
    },
    updateComment: async (input) => {
      const comment = storage.updateReviewComment(input.commentId, input.body.trim());
      if (comment) {
        mutationListener?.(comment.projectId, "comments");
      }

      return comment ? reviewCommentView(comment) : null;
    },
    updateDiffTarget: async () => {
      throw new Error("updateDiffTarget is outside the D6a skeleton");
    }
  };

  return {
    cleanup: () => {
      storage.close();
    },
    deps,
    identity,
    pairSecret,
    project,
    setMutationListener: (listener) => {
      mutationListener = listener;
    }
  };
}

async function loadFixtureReviewState(storage: DifftrayStorage, projectId: string) {
  const project = storage.getProject(projectId);

  if (!project) {
    throw new Error(`Missing integration project: ${projectId}`);
  }

  const diffResult = await loadWorkingTreeDiffSummaries(project.path);
  const reviewTarget = {
    ...reviewTargetFromGit(diffResult.reviewTarget),
    projectId: project.id
  };

  if (reviewTarget.kind !== "working_tree") {
    throw new Error(`Unexpected integration review target: ${reviewTarget.kind}`);
  }

  const reviewTargetId = createReviewTargetId(reviewTarget);
  storage.upsertReviewTarget({
    headKind: "working_tree",
    ...(reviewTarget.headRefName ? { headRefName: reviewTarget.headRefName } : {}),
    headRefSha: reviewTarget.headSha,
    id: reviewTargetId,
    mode: "working_tree",
    projectId: reviewTarget.projectId
  });
  const diffs = diffResult.files.map((file) => fileDiffFromGit(file));
  const states = resolveReviewStates({
    diffs,
    lineageMarks: listCarryOverMarks(storage, reviewTarget),
    marks: storage.listReviewMarks(reviewTargetId),
    reviewTarget,
    showGeneratedFiles: storage.getAppSettings().showGeneratedFiles
  });
  const files = states.map((state, index) => {
    const summary = diffResult.files[index];

    if (!summary) {
      throw new Error(`Missing integration diff summary: ${state.path}`);
    }

    return { state, summary };
  });

  return { files, project, reviewTarget, reviewTargetId, states };
}

async function loadWorkspaceView(
  storage: DifftrayStorage,
  projectId: string
): ReturnType<CompanionDeps["loadWorkspaceView"]> {
  const { files, project, reviewTarget, reviewTargetId, states } =
    await loadFixtureReviewState(storage, projectId);

  return reviewWorkspaceView({
    comments: storage.listReviewComments(reviewTargetId),
    fileComments: storage.listReviewFileComments(reviewTargetId),
    files,
    progress: calculateProgress(states),
    project,
    reviewNote: storage.getReviewNote(createReviewNoteScopeId(reviewTarget)),
    reviewNoteVersion: storage.getReviewNoteSnapshot(
      createReviewNoteScopeId(reviewTarget)
    ).token,
    reviewTarget,
    reviewTargetId
  });
}

async function loadFileDiff(
  storage: DifftrayStorage,
  projectId: string,
  pathName: string
): ReturnType<CompanionDeps["loadFileDiff"]> {
  const project = storage.getProject(projectId);

  if (!project) {
    throw new Error(`Missing integration project: ${projectId}`);
  }

  const workspace = await loadWorkspaceView(storage, projectId);
  const file = workspace.files.find((candidate) => candidate.path === pathName);

  if (!file) {
    throw new Error(`Missing integration file: ${pathName}`);
  }

  const gitDiff = await loadWorkingTreeFileDiff(project.path, pathName);

  if (!gitDiff) {
    throw new Error(`Missing integration git diff: ${pathName}`);
  }

  const diff = fileDiffFromGit(gitDiff);
  const patch = patchForDiff(diff);
  const summary = summarizePatch(patch);
  const textContent = diff.content.kind === "text" ? diff.content : undefined;

  return {
    content: {
      additions: summary.additions,
      deletions: summary.deletions,
      ...(textContent?.newText !== undefined ? { newText: textContent.newText } : {}),
      ...(textContent?.oldText !== undefined ? { oldText: textContent.oldText } : {}),
      patch,
      path: diff.newPath,
      status: diff.status
    },
    contentKind: diff.content.kind,
    diffHash: file.diffHash
  };
}

async function commentsReport(
  storage: DifftrayStorage,
  projectId: string
): Promise<string> {
  const workspace = await loadWorkspaceView(storage, projectId);
  const comments = await Promise.all(
    workspace.comments.map(async (comment) => {
      const diff = await loadFileDiff(storage, projectId, comment.path);
      const context = commentReportContext(comment, diff.content);

      return {
        body: comment.body,
        ...(context ? { context } : {}),
        lineEnd: comment.lineEnd,
        lineStart: comment.lineStart,
        path: comment.path,
        side: comment.side
      };
    })
  );

  return formatReviewCommentsReport({
    comments,
    projectName: workspace.project.name,
    targetLabel: reviewTargetLabel(workspace.reviewTarget)
  });
}

function workspaceSummaryFromWorkspace(
  workspace: Awaited<ReturnType<CompanionDeps["loadWorkspaceView"]>>
) {
  return {
    files: workspace.files.map((file) => ({
      invalidated: file.invalidated,
      path: file.path,
      reviewed: file.reviewed
    })),
    progress: workspace.progress
  };
}

async function createFixtureRepo(root: string): Promise<string> {
  const repo = path.join(root, "repo");
  await git(root, "init", "--initial-branch=main", "repo");
  await git(repo, "config", "user.email", "difftray@example.test");
  await git(repo, "config", "user.name", "Difftray Test");
  await mkdir(path.join(repo, "nested"));
  await writeFile(path.join(repo, "binary.dat"), Buffer.from([0, 1, 2, 3]));
  await writeFile(path.join(repo, "renamed-old.txt"), "before rename\n");
  await writeFile(path.join(repo, "tracked.txt"), "initial\n");
  await git(repo, "add", "binary.dat", "renamed-old.txt", "tracked.txt");
  await git(repo, "commit", "-m", "initial");
  await writeFile(path.join(repo, "binary.dat"), Buffer.from([0, 1, 2, 3, 4]));
  await git(repo, "mv", "renamed-old.txt", "renamed-new.txt");
  await writeFile(path.join(repo, "tracked.txt"), "changed\n");

  return repo;
}

async function createTempRoot(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), "difftray-companion-integration-"));
  const realRoot = await realpath(root);
  tempRoots.push(realRoot);

  return realRoot;
}

async function git(cwd: string, ...args: string[]): Promise<void> {
  await execFileAsync("git", args, { cwd });
}

function readWorkspace(
  body: unknown
): Awaited<ReturnType<CompanionDeps["loadWorkspaceView"]>> {
  const workspace = (body as { readonly workspace?: unknown }).workspace;

  if (!workspace || typeof workspace !== "object") {
    throw new Error(`Missing integration workspace: ${JSON.stringify(body)}`);
  }

  return workspace as Awaited<ReturnType<CompanionDeps["loadWorkspaceView"]>>;
}

function readWorkspaceFile(
  workspace: Awaited<ReturnType<CompanionDeps["loadWorkspaceView"]>>,
  pathName: string
) {
  const file = workspace.files.find((candidate) => candidate.path === pathName);

  if (!file) {
    throw new Error(`Missing integration workspace file: ${pathName}`);
  }

  return file;
}

function readComment(body: unknown) {
  const comment = (body as { readonly comment?: unknown }).comment;

  if (!comment || typeof comment !== "object") {
    throw new Error(`Missing integration comment: ${JSON.stringify(body)}`);
  }

  return comment as Awaited<ReturnType<CompanionDeps["createComment"]>>;
}

function readPairRequestId(body: unknown): string {
  const pairRequestId = (body as { readonly pairRequestId?: unknown }).pairRequestId;

  if (typeof pairRequestId !== "string") {
    throw new Error(`Missing integration pair request id: ${JSON.stringify(body)}`);
  }

  return pairRequestId;
}

function concreteRoutePath(routePath: string, projectId: string): string {
  return routePath.replace(":projectId", projectId).replace(":commentId", "comment-1");
}

function tamperedRouteEnvelope(input: {
  readonly logicalMethod: string;
  readonly path: string;
  readonly serverPublicKey: string;
}): EncryptedEnvelope {
  requestCounter += 1;
  const envelope = sealEnvelope({
    devicePublicKey,
    plaintext: {
      method: input.logicalMethod,
      path: input.path,
      requestId: `integration-tampered-${requestCounter}`,
      ts: new Date().toISOString()
    },
    recipientPublicKey: input.serverPublicKey,
    senderSecretKey: deviceSecretKey
  });

  return { ...envelope, box: replaceFirstBase64UrlChar(envelope.box) };
}

function replaceFirstBase64UrlChar(value: string): string {
  const replacement = value.startsWith("A") ? "B" : "A";

  return `${replacement}${value.slice(1)}`;
}

function httpGetWithHost(
  baseUrl: string,
  pathname: string,
  host: string
): Promise<{ readonly body: unknown; readonly status: number }> {
  const url = new URL(baseUrl);

  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        headers: { host },
        hostname: url.hostname,
        method: "GET",
        path: pathname,
        port: url.port
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
        });
        response.on("end", () => {
          const rawBody = Buffer.concat(chunks).toString("utf8");
          resolve({
            body: rawBody ? (JSON.parse(rawBody) as unknown) : null,
            status: response.statusCode ?? 0
          });
        });
      }
    );
    request.on("error", reject);
    request.end();
  });
}

async function boxedPairRequest(input: {
  readonly baseUrl: string;
  readonly body: unknown;
  readonly serverPublicKey: string;
}): Promise<{
  readonly body: unknown;
  readonly wireStatus: number;
}> {
  const envelope = sealEnvelope({
    devicePublicKey,
    plaintext: input.body,
    recipientPublicKey: input.serverPublicKey,
    senderSecretKey: deviceSecretKey
  });
  const response = await fetch(`${input.baseUrl}/companion/v1/pair`, {
    body: JSON.stringify(envelope),
    headers: { "content-type": "application/x-difftray-envelope" },
    method: "POST"
  });
  const responseBody = (await response.json()) as EncryptedEnvelope;
  const opened = openEnvelope({
    envelope: responseBody,
    recipientSecretKey: deviceSecretKey,
    senderPublicKey: input.serverPublicKey
  });

  if (!opened.ok) {
    throw new Error(`Failed to open integration pair response: ${opened.error}`);
  }

  return {
    body: opened.value,
    wireStatus: response.status
  };
}

async function encryptedRequest(input: {
  readonly baseUrl: string;
  readonly body?: unknown;
  readonly capabilities?: readonly string[];
  readonly logicalMethod: string;
  readonly path: string;
  readonly serverPublicKey: string;
}): Promise<{
  readonly plain: EnvelopeResponsePlain;
  readonly wireStatus: number;
}> {
  requestCounter += 1;
  const requestId = `integration-request-${requestCounter}`;
  const envelope = sealEnvelope({
    devicePublicKey,
    plaintext: {
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.capabilities ? { capabilities: input.capabilities } : {}),
      method: input.logicalMethod,
      path: input.path,
      requestId,
      ts: new Date().toISOString()
    },
    recipientPublicKey: input.serverPublicKey,
    senderSecretKey: deviceSecretKey
  });
  const response = await fetch(`${input.baseUrl}${input.path}`, {
    body: JSON.stringify(envelope),
    headers: { "content-type": "application/x-difftray-envelope" },
    method: "POST"
  });
  const responseBody = (await response.json()) as unknown;
  const opened = openEnvelope({
    envelope: responseBody as EncryptedEnvelope,
    expectedRequestId: requestId,
    recipientSecretKey: deviceSecretKey,
    senderPublicKey: input.serverPublicKey
  });

  if (!opened.ok) {
    throw new Error(
      `Failed to open integration response (${response.status}): ${opened.error}; ${JSON.stringify(responseBody)}`
    );
  }

  return {
    plain: opened.value as EnvelopeResponsePlain,
    wireStatus: response.status
  };
}

function rawEncryptedRequest(input: {
  readonly baseUrl: string;
  readonly body?: unknown;
  readonly logicalMethod: string;
  readonly path: string;
  readonly serverPublicKey: string;
}): Promise<Response> {
  requestCounter += 1;
  const envelope = sealEnvelope({
    devicePublicKey,
    plaintext: {
      ...(input.body === undefined ? {} : { body: input.body }),
      method: input.logicalMethod,
      path: input.path,
      requestId: `integration-raw-${requestCounter}`,
      ts: new Date().toISOString()
    },
    recipientPublicKey: input.serverPublicKey,
    senderSecretKey: deviceSecretKey
  });

  return fetch(`${input.baseUrl}${input.path}`, {
    body: JSON.stringify(envelope),
    headers: { "content-type": "application/x-difftray-envelope" },
    method: "POST"
  });
}

async function authenticatedSocket(
  baseUrl: string,
  serverPublicKey: string
): Promise<WebSocket> {
  const socket = new WebSocket(`${baseUrl.replace("http:", "ws:")}/companion/v1/events`);
  await waitForSocketOpen(socket);
  socket.send(
    JSON.stringify(
      sealEnvelope({
        devicePublicKey,
        plaintext: {
          kind: "auth",
          ts: new Date().toISOString()
        },
        recipientPublicKey: serverPublicKey,
        senderSecretKey: deviceSecretKey
      })
    )
  );

  return socket;
}

function openServerEventEnvelope(data: string, serverPublicKey: string): unknown {
  const opened = openEnvelope({
    envelope: JSON.parse(data) as EncryptedEnvelope,
    recipientSecretKey: deviceSecretKey,
    senderPublicKey: serverPublicKey
  });

  if (!opened.ok) {
    throw new Error(`Failed to open integration websocket event: ${opened.error}`);
  }

  return opened.value;
}

async function waitForSocketOpen(socket: WebSocket): Promise<void> {
  if (socket.readyState === WebSocket.OPEN) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
}

async function waitForSocketClose(socket: WebSocket, timeoutMs = 6_000): Promise<number> {
  return await withTimeout(
    new Promise<number>((resolve) => {
      socket.once("close", (code) => {
        resolve(code);
      });
    }),
    "Timed out waiting for websocket close",
    timeoutMs
  );
}

async function waitForSocketMessage(socket: WebSocket): Promise<string> {
  return await withTimeout(
    new Promise<string>((resolve, reject) => {
      socket.once("close", (code) => {
        reject(new Error(`WebSocket closed before message: ${code}`));
      });
      socket.once("message", (data) => {
        resolve(data.toString("utf8"));
      });
    }),
    "Timed out waiting for websocket message"
  );
}

async function waitForServerEvent(
  socket: WebSocket,
  serverPublicKey: string,
  kind: string
): Promise<unknown> {
  return await withTimeout(
    new Promise<unknown>((resolve, reject) => {
      const onClose = (code: number): void => {
        socket.off("message", onMessage);
        reject(new Error(`WebSocket closed before ${kind}: ${String(code)}`));
      };
      const onMessage = (data: RawData): void => {
        const event = openServerEventEnvelope(data.toString("utf8"), serverPublicKey);

        if ((event as { readonly kind?: unknown }).kind !== kind) {
          return;
        }

        socket.off("close", onClose);
        socket.off("message", onMessage);
        resolve(event);
      };

      socket.on("close", onClose);
      socket.on("message", onMessage);
    }),
    `Timed out waiting for websocket event: ${kind}`
  );
}

function sendAuthenticatedPing(socket: WebSocket, serverPublicKey: string): void {
  socket.send(
    JSON.stringify(
      sealEnvelope({
        devicePublicKey,
        plaintext: { kind: "ping", ts: new Date().toISOString() },
        recipientPublicKey: serverPublicKey,
        senderSecretKey: deviceSecretKey
      })
    )
  );
}

async function withTimeout<T>(
  promise: Promise<T>,
  message: string,
  timeoutMs = 6_000
): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<T>((_, reject) => {
    timeout = setTimeout(() => {
      reject(new Error(message));
    }, timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

function assertNoAttribution(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(assertNoAttribution);
    return;
  }
  if (value === null || typeof value !== "object") return;
  for (const [key, entry] of Object.entries(value)) {
    expect(["createdBy", "lastEditedBy", "noteVersion"]).not.toContain(key);
    assertNoAttribution(entry);
  }
}
