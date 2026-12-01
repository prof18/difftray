import { request, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES,
  COMPANION_CAPABILITY_PROJECT_COMMIT_SUBJECT,
  COMPANION_CAPABILITY_PROJECT_IDENTITY,
  COMPANION_CAPABILITY_PROJECT_SUMMARY_STATE,
  COMPANION_CAPABILITY_REPOSITORY_SCAN_STATE,
  COMPANION_CAPABILITY_REVIEW_SINCE,
  COMPANION_CAPABILITY_WORKTREE_LABELS,
  COMPANION_PROTOCOL_VERSION,
  openEnvelope,
  sealEnvelope,
  type EncryptedEnvelope,
  type EnvelopeResponsePlain
} from "@difftray/companion-protocol";
import { WebSocket } from "ws";

import { StaleReviewTargetError, type CompanionDeps } from "./api.js";
import { createCompanionEnvelopeVerifier } from "./auth.js";
import { ExpectedUnavailableWorktreeError } from "../repository-worktree-service.js";
import { createCompanionServer } from "./server.js";

type StartedServer = {
  readonly baseUrl: string;
  readonly server: Awaited<ReturnType<typeof createCompanionServer>>;
};

const startedServers: StartedServer[] = [];
const serverPublicKey = "B6N8vBQgk8i3VdwbEOhstCY3StFqqFPtC9_AsrhtHHw";
const serverSecretKey = "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA";
const devicePublicKey = "VxR2nRFr92Q2rnS8eT0sMK0ZA8WaxSc4BcfiaYtBDDY";
const deviceSecretKey = "ZWZnaGlqa2xtbm9wcXJzdHV2d3h5ent8fX5_gIGCg4Q";
let requestCounter = 0;

afterEach(async () => {
  const servers = startedServers.splice(0);

  await Promise.all(servers.map(({ server }) => server.stop()));
});

describe("companion server core", () => {
  it("returns the server identity from the handshake endpoint", async () => {
    const { baseUrl } = await startServer();

    const response = await fetch(`${baseUrl}/companion/v1/handshake`);

    await expect(response.json()).resolves.toEqual({
      appVersion: "0.0.0-test",
      pairingOpen: false,
      protocolVersion: 1,
      serverId: "server-test",
      serverName: "Test Mac",
      serverPublicKey
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("access-control-allow-origin")).toBeNull();
    expect(response.headers.get("x-difftray-protocol")).toBe("1");
  });

  it("maps unknown routes and malformed JSON to companion error bodies", async () => {
    const { baseUrl } = await startServer();

    const missing = await fetch(`${baseUrl}/companion/v1/nope`);
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toMatchObject({
      error: { code: "not_found", protocolVersion: 1 }
    });

    const malformed = await fetch(`${baseUrl}/companion/v1/pair`, {
      body: "{",
      headers: { "content-type": "application/json" },
      method: "POST"
    });
    expect(malformed.status).toBe(400);
    await expect(malformed.json()).resolves.toMatchObject({
      error: { code: "bad_request", protocolVersion: 1 }
    });
  });

  it("approves QR pair requests through the pairing route", async () => {
    const pairRequests: unknown[] = [];
    const { baseUrl } = await startServer({
      companionAuth: {
        approvePairRequest: () => ({ reason: "not_found", status: "rejected" }),
        cancelPairing: () => undefined,
        denyPairRequest: () => ({ status: "denied" }),
        getActivePairingSession: () => null,
        getPairRequestStatus: () => ({ reason: "not_found", status: "rejected" }),
        listPendingPairRequests: () => [],
        pairDevice: (requestBody) => {
          pairRequests.push(requestBody);

          return {
            deviceId: requestBody.deviceId,
            devicePublicKey: requestBody.devicePublicKey,
            status: "approved"
          };
        },
        startPairing: () => ({
          code: "123456",
          expiresAt: "2026-07-02T12:05:00.000Z",
          secret: "pairing-secret"
        })
      }
    });

    const plaintextResponse = await fetch(`${baseUrl}/companion/v1/pair`, {
      body: JSON.stringify({
        deviceId: "device-1",
        deviceName: "Marco's iPhone",
        devicePublicKey,
        platform: "ios",
        protocolVersion: 1,
        secret: "pairing-secret"
      }),
      headers: { "content-type": "application/json" },
      method: "POST"
    });
    expect(plaintextResponse.status).toBe(401);

    const response = await boxedPairRequest({
      baseUrl,
      body: {
        deviceId: "device-1",
        deviceName: "Marco's iPhone",
        devicePublicKey,
        platform: "ios",
        protocolVersion: 1,
        secret: "pairing-secret"
      }
    });

    expect(response.wireStatus).toBe(200);
    expect(response.body).toEqual({
      serverId: "server-test",
      serverName: "Test Mac",
      status: "approved"
    });
    expect(pairRequests).toEqual([
      {
        deviceId: "device-1",
        deviceName: "Marco's iPhone",
        devicePublicKey,
        platform: "ios",
        protocolVersion: 1,
        secret: "pairing-secret"
      }
    ]);
  });

  it("rejects pair requests from unsupported mobile protocol versions", async () => {
    const pairDevice = vi.fn();
    const { baseUrl } = await startServer({
      companionAuth: {
        approvePairRequest: () => ({ reason: "not_found", status: "rejected" }),
        cancelPairing: () => undefined,
        denyPairRequest: () => ({ status: "denied" }),
        getActivePairingSession: () => null,
        getPairRequestStatus: () => ({ reason: "not_found", status: "rejected" }),
        listPendingPairRequests: () => [],
        pairDevice,
        startPairing: () => ({
          code: "123456",
          expiresAt: "2026-07-02T12:05:00.000Z",
          secret: "pairing-secret"
        })
      }
    });

    const response = await boxedPairRequest({
      baseUrl,
      body: {
        deviceId: "device-1",
        deviceName: "Marco's iPhone",
        devicePublicKey,
        platform: "ios",
        protocolVersion: COMPANION_PROTOCOL_VERSION + 1,
        secret: "pairing-secret"
      }
    });

    expect(response.wireStatus).toBe(400);
    expect(response.body).toMatchObject({
      error: {
        code: "protocol_mismatch",
        protocolVersion: COMPANION_PROTOCOL_VERSION
      }
    });
    expect(pairDevice).not.toHaveBeenCalled();
  });

  it("returns pair request status for manual-code polling", async () => {
    const { baseUrl } = await startServer({
      companionAuth: {
        approvePairRequest: () => ({ reason: "not_found", status: "rejected" }),
        cancelPairing: () => undefined,
        denyPairRequest: () => ({ status: "denied" }),
        getActivePairingSession: () => null,
        getPairRequestStatus: (id) => {
          switch (id) {
            case "pending-request":
              return { devicePublicKey, status: "pending" };
            case "approved-request":
              return { devicePublicKey, status: "approved" };
            case "denied-request":
              return { status: "denied" };
            case "expired-request":
              return { reason: "pairing_expired", status: "rejected" };
            default:
              return { reason: "not_found", status: "rejected" };
          }
        },
        listPendingPairRequests: () => [],
        pairDevice: () => ({ reason: "pairing_expired", status: "rejected" }),
        startPairing: () => ({
          code: "123456",
          expiresAt: "2026-07-02T12:05:00.000Z",
          secret: "pairing-secret"
        })
      }
    });

    const pending = await boxedPairStatusRequest({
      baseUrl,
      pairRequestId: "pending-request"
    });
    const approved = await boxedPairStatusRequest({
      baseUrl,
      pairRequestId: "approved-request"
    });
    const denied = await fetch(`${baseUrl}/companion/v1/pair/denied-request`);
    const expired = await fetch(`${baseUrl}/companion/v1/pair/expired-request`);
    const missing = await fetch(`${baseUrl}/companion/v1/pair/missing-request`);

    expect(pending).toEqual({
      body: { status: "pending" },
      wireStatus: 200
    });
    expect(approved).toEqual({
      body: {
        serverId: "server-test",
        serverName: "Test Mac",
        status: "approved"
      },
      wireStatus: 200
    });
    expect(denied.status).toBe(403);
    await expect(denied.json()).resolves.toMatchObject({
      error: { code: "forbidden", protocolVersion: 1 }
    });
    expect(expired.status).toBe(410);
    await expect(expired.json()).resolves.toMatchObject({
      error: { code: "pairing_expired", protocolVersion: 1 }
    });
    expect(missing.status).toBe(404);
    await expect(missing.json()).resolves.toMatchObject({
      error: { code: "not_found", protocolVersion: 1 }
    });
  });

  it("rejects bad Host headers before routing", async () => {
    const { baseUrl } = await startServer();

    const evil = await rawRequest(`${baseUrl}/companion/v1/handshake`, {
      host: "evil.example:48620"
    });
    const unrelatedTailnet = await rawRequest(`${baseUrl}/companion/v1/handshake`, {
      host: "not-this-mac.tailnet.ts.net:48620"
    });

    expect(evil.status).toBe(403);
    expect(evil.body).toMatchObject({
      error: { code: "forbidden", protocolVersion: 1 }
    });
    expect(unrelatedTailnet.status).toBe(403);
    expect(unrelatedTailnet.body).toMatchObject({
      error: { code: "forbidden", protocolVersion: 1 }
    });
  });

  it("enforces URL length and body size caps", async () => {
    const { baseUrl } = await startServer();

    const longUrl = await fetch(`${baseUrl}/companion/v1/handshake?${"q".repeat(4097)}`);
    expect(longUrl.status).toBe(414);
    await expect(longUrl.json()).resolves.toMatchObject({
      error: { code: "bad_request", protocolVersion: 1 }
    });

    const oversizedBody = await fetch(`${baseUrl}/companion/v1/pair`, {
      body: JSON.stringify({ payload: "x".repeat(256 * 1024) }),
      headers: { "content-type": "application/json" },
      method: "POST"
    });
    expect(oversizedBody.status).toBe(413);
    await expect(oversizedBody.json()).resolves.toMatchObject({
      error: { code: "bad_request", protocolVersion: 1 }
    });
  });

  it("rate limits repeated requests per remote address", async () => {
    const { baseUrl } = await startServer();
    const handshakeResponses = await sequentialRequests(121, () =>
      fetch(`${baseUrl}/companion/v1/handshake`)
    );
    const pairResponses = await sequentialRequests(11, () =>
      fetch(`${baseUrl}/companion/v1/pair`, {
        body: "{}",
        headers: { "content-type": "application/json" },
        method: "POST"
      })
    );

    expect(handshakeResponses.at(119)?.status).not.toBe(429);
    expect(handshakeResponses.at(120)?.status).toBe(429);
    expect(pairResponses.at(9)?.status).not.toBe(429);
    expect(pairResponses.at(10)?.status).toBe(429);
  });

  it("rate limits worktree listings on the encrypted POST transport separately from opens", async () => {
    const { baseUrl } = await startServer({
      openProjectWorktree: async () => ({
        id: "opened-project",
        name: "Opened project",
        path: "/tmp/opened-project"
      })
    });

    const openResponses = [];
    for (let index = 0; index < 10; index += 1) {
      openResponses.push(
        await rawEncryptedRequest({
          baseUrl,
          body: { worktreeId: "worktree-id" },
          logicalMethod: "POST",
          path: "/companion/v1/projects/project-1/worktrees/open"
        })
      );
    }

    const listResponses = [];
    for (let index = 0; index < 21; index += 1) {
      listResponses.push(
        await rawEncryptedRequest({
          baseUrl,
          logicalMethod: "GET",
          path: "/companion/v1/projects/project-1/worktrees"
        })
      );
    }

    expect(openResponses.every(({ status }) => status === 200)).toBe(true);
    expect(listResponses.slice(0, 20).every(({ status }) => status === 200)).toBe(true);
    expect(listResponses.at(20)?.status).toBe(429);
  });

  it("returns not_found for an unknown project before listing worktrees", async () => {
    const listProjectWorktrees = vi.fn(async () => {
      throw new Error("unexpected list for unknown project");
    });
    const { baseUrl } = await startServer({
      listProjectWorktrees,
      storage: {
        ...testCompanionStorage(),
        getProject: () => null
      }
    });

    const response = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects/stale-project/worktrees"
    });

    expect(response.wireStatus).toBe(404);
    expect(response.plain).toMatchObject({
      body: {
        error: { code: "not_found", protocolVersion: COMPANION_PROTOCOL_VERSION }
      },
      status: 404
    });
    expect(listProjectWorktrees).not.toHaveBeenCalled();
  });

  it("maps a project disappearing during worktree listing to not_found", async () => {
    const listProjectWorktrees = vi.fn(async () => {
      throw new ExpectedUnavailableWorktreeError("project was removed");
    });
    const { baseUrl } = await startServer({ listProjectWorktrees });

    const response = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/worktrees"
    });

    expect(response.wireStatus).toBe(404);
    expect(response.plain).toMatchObject({
      body: {
        error: { code: "not_found", protocolVersion: COMPANION_PROTOCOL_VERSION }
      },
      status: 404
    });
    expect(listProjectWorktrees).toHaveBeenCalledOnce();
  });

  it("maps only expected unavailable worktree errors to not_found", async () => {
    const expected = await encryptedRequest({
      baseUrl: (
        await startServer({
          openProjectWorktree: async () => {
            throw new ExpectedUnavailableWorktreeError("stale worktree");
          }
        })
      ).baseUrl,
      body: { worktreeId: "worktree-id" },
      logicalMethod: "POST",
      path: "/companion/v1/projects/project-1/worktrees/open"
    });

    expect(expected.wireStatus).toBe(404);
    expect(expected.plain.body).toMatchObject({
      error: { code: "not_found", protocolVersion: COMPANION_PROTOCOL_VERSION }
    });
  });

  it("seals genuine worktree open failures as internal", async () => {
    const { baseUrl } = await startServer({
      openProjectWorktree: async () => {
        throw new Error("git unavailable");
      }
    });

    const response = await encryptedRequest({
      baseUrl,
      body: { worktreeId: "worktree-id" },
      logicalMethod: "POST",
      path: "/companion/v1/projects/project-1/worktrees/open"
    });

    expect(response.wireStatus).toBe(500);
    expect(response.plain.body).toMatchObject({
      error: { code: "internal", protocolVersion: COMPANION_PROTOCOL_VERSION }
    });
  });

  it("returns batched worktree availability and rejects invalid batch bodies", async () => {
    const listProjectWorktreeAvailability = vi.fn(async (projectIds: readonly string[]) =>
      projectIds.map((projectId) => ({
        hasSiblingWorktrees: projectId === "project-1",
        projectId
      }))
    );
    const { baseUrl } = await startServer({ listProjectWorktreeAvailability });

    const valid = await encryptedRequest({
      baseUrl,
      body: { projectIds: ["project-1"] },
      logicalMethod: "POST",
      path: "/companion/v1/projects/worktree-availability"
    });
    const unknown = await encryptedRequest({
      baseUrl,
      body: { projectIds: ["project-2"] },
      logicalMethod: "POST",
      path: "/companion/v1/projects/worktree-availability"
    });
    const duplicate = await encryptedRequest({
      baseUrl,
      body: { projectIds: ["project-1", "project-1"] },
      logicalMethod: "POST",
      path: "/companion/v1/projects/worktree-availability"
    });

    expect(valid.plain).toMatchObject({
      body: {
        availability: [{ hasSiblingWorktrees: true, projectId: "project-1" }]
      },
      status: 200
    });
    expect(unknown.plain).toMatchObject({
      body: { error: { code: "not_found" } },
      status: 404
    });
    expect(duplicate.plain.status).toBe(400);
    expect(listProjectWorktreeAvailability).toHaveBeenCalledTimes(1);
  });

  it("validates file diff paths against the current workspace before loading content", async () => {
    const calls: string[] = [];
    const { baseUrl } = await startServer({
      loadFileDiff: async (_projectId, path) => {
        calls.push(path);

        return {
          content: {
            additions: 1,
            deletions: 0,
            patch: "@@ -0,0 +1 @@\n+hello",
            path,
            status: "modified"
          },
          contentKind: "text",
          diffHash: "diff-hash"
        };
      }
    });

    const valid = await encryptedRequest({
      baseUrl,
      body: { path: "src/app.ts" },
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/files/diff"
    });
    expect(valid.wireStatus).toBe(200);
    expect(valid.plain.status).toBe(200);
    expect(valid.plain.body).toMatchObject({
      contentKind: "text",
      diffHash: "diff-hash"
    });

    const traversal = await encryptedRequest({
      baseUrl,
      body: { path: "../secret.txt" },
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/files/diff"
    });
    const absolute = await encryptedRequest({
      baseUrl,
      body: { path: "/etc/passwd" },
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/files/diff"
    });
    const outsideDiff = await encryptedRequest({
      baseUrl,
      body: { path: "README.md" },
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/files/diff"
    });

    expect(traversal.plain.status).toBe(404);
    expect(absolute.plain.status).toBe(404);
    expect(outsideDiff.plain.status).toBe(404);
    expect(calls).toEqual(["src/app.ts"]);
  });

  it("loads one validated image side at a time", async () => {
    const calls: {
      readonly diffHash: string;
      readonly path: string;
      readonly previousPath: string | undefined;
      readonly side: "new" | "old";
      readonly status: string;
    }[] = [];
    const { baseUrl } = await startServer({
      loadFileImage: async (_projectId, path, side, diffHash, previousPath, status) => {
        calls.push({ diffHash, path, previousPath, side, status });
        return {
          diffHash: "diff-hash",
          image: {
            dataBase64: "iVBORw0KGgo=",
            height: 180,
            mimeType: "image/png",
            width: 320
          },
          side
        };
      },
      loadWorkspaceView: async (projectId) => {
        const workspace = testWorkspace(projectId);

        return {
          ...workspace,
          files: workspace.files.map((file) => ({
            ...file,
            previousPath: "src/old-app.ts",
            status: "renamed" as const
          }))
        };
      }
    });

    const valid = await encryptedRequest({
      baseUrl,
      body: { path: "src/app.ts", side: "new" },
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/files/image"
    });
    const unsupportedSide = await encryptedRequest({
      baseUrl,
      body: { path: "src/app.ts", side: "both" },
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/files/image"
    });
    const outsideDiff = await encryptedRequest({
      baseUrl,
      body: { path: "README.md", side: "new" },
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/files/image"
    });

    expect(valid.plain.status).toBe(200);
    expect(valid.plain.body).toMatchObject({
      diffHash: "diff-hash",
      image: { mimeType: "image/png", width: 320 },
      side: "new"
    });
    expect(unsupportedSide.plain.status).toBe(400);
    expect(outsideDiff.plain.status).toBe(404);
    expect(calls).toEqual([
      {
        diffHash: "diff-hash",
        path: "src/app.ts",
        previousPath: "src/old-app.ts",
        side: "new",
        status: "renamed"
      }
    ]);
  });

  it("includes project review summaries in the authenticated projects list", async () => {
    const { baseUrl } = await startServer({
      listRecentProjects: async () => [
        {
          id: "project-1",
          name: "Difftray",
          path: "/repo",
          reviewSummary: {
            attentionCount: 1,
            progress: {
              reviewedVisibleFiles: 3,
              totalVisibleReviewableFiles: 7
            }
          }
        }
      ]
    });

    const response = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects"
    });

    expect(response.wireStatus).toBe(200);
    expect(response.plain).toMatchObject({
      body: {
        projects: [
          {
            id: "project-1",
            reviewSummary: {
              attentionCount: 1,
              progress: {
                reviewedVisibleFiles: 3,
                totalVisibleReviewableFiles: 7
              }
            }
          }
        ]
      },
      status: 200
    });
  });

  it("only exposes pending project summaries to clients that opt in", async () => {
    const requestedSummaryModes: string[] = [];
    const { baseUrl } = await startServer({
      areProjectSummariesPending: () => true,
      listRecentProjects: async (...args: unknown[]) => {
        const options = args[0] as { readonly summaryMode?: string } | undefined;
        const summaryMode = options?.summaryMode ?? "missing";
        requestedSummaryModes.push(summaryMode);
        return [
          {
            id: "project-1",
            name: "Difftray",
            path: "/repo",
            ...(summaryMode === "complete"
              ? {
                  reviewSummary: {
                    attentionCount: 0,
                    progress: {
                      reviewedVisibleFiles: 2,
                      totalVisibleReviewableFiles: 3
                    }
                  }
                }
              : {})
          }
        ];
      }
    });

    const legacyResponse = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects"
    });
    const capableResponse = await encryptedRequest({
      baseUrl,
      capabilities: [COMPANION_CAPABILITY_PROJECT_SUMMARY_STATE],
      logicalMethod: "GET",
      path: "/companion/v1/projects"
    });

    expect(legacyResponse.plain.body).toEqual({
      projects: [
        {
          id: "project-1",
          name: "Difftray",
          path: "/repo",
          reviewSummary: {
            attentionCount: 0,
            progress: {
              reviewedVisibleFiles: 2,
              totalVisibleReviewableFiles: 3
            }
          }
        }
      ]
    });
    expect(capableResponse.plain.body).toEqual({
      projects: [{ id: "project-1", name: "Difftray", path: "/repo" }],
      summariesPending: true
    });
    expect(requestedSummaryModes).toEqual(["complete", "background"]);
  });

  it("answers 404 for the workspace of an unavailable project", async () => {
    const loadWorkspaceView = vi.fn(async () => testWorkspace("project-1"));
    const { baseUrl } = await startServer({
      isProjectAvailable: async () => false,
      loadWorkspaceView
    });

    const response = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/workspace"
    });

    expect(response.plain.status).toBe(404);
    expect(response.plain.body).toEqual({
      error: expect.objectContaining({ code: "not_found", protocolVersion: 1 })
    });
    expect(loadWorkspaceView).not.toHaveBeenCalled();
  });

  it("answers 404 when the project vanishes during a workspace load", async () => {
    let available = true;
    const { baseUrl } = await startServer({
      isProjectAvailable: async () => available,
      loadWorkspaceView: async () => {
        available = false;
        throw new Error("gone");
      }
    });

    const response = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/workspace"
    });

    expect(response.plain.status).toBe(404);
    expect(response.plain.body).toEqual({
      error: expect.objectContaining({ code: "not_found", protocolVersion: 1 })
    });
  });

  it("keeps a workspace load failure internal while the project is available", async () => {
    const { baseUrl } = await startServer({
      isProjectAvailable: async () => true,
      loadWorkspaceView: async () => {
        throw new Error("git failed");
      }
    });

    const response = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/workspace"
    });

    expect(response.wireStatus).toBe(500);
    expect(response.plain.body).toMatchObject({
      error: { code: "internal", protocolVersion: COMPANION_PROTOCOL_VERSION }
    });
  });

  it("answers 404 when the project vanishes after a successful workspace load", async () => {
    let available = true;
    const { baseUrl } = await startServer({
      isProjectAvailable: async () => available,
      loadWorkspaceView: async () => {
        available = false;
        return testWorkspace("project-1");
      }
    });

    const response = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/workspace"
    });

    expect(response.plain.status).toBe(404);
    expect(response.plain.body).toEqual({
      error: expect.objectContaining({ code: "not_found", protocolVersion: 1 })
    });
  });

  it("only exposes structured worktree identity to clients that opt in", async () => {
    const project = {
      id: "project-1",
      name: "worktree-folder",
      path: "/repo/worktree-folder",
      repositoryName: "Difftray",
      worktreeName: "feature/compatibility"
    };
    const { baseUrl } = await startServer({
      listRecentProjects: async () => [project],
      loadWorkspaceView: async () => ({
        ...testWorkspace(project.id),
        project
      })
    });

    const legacyProjects = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects"
    });
    const capableProjects = await encryptedRequest({
      baseUrl,
      capabilities: [COMPANION_CAPABILITY_PROJECT_IDENTITY],
      logicalMethod: "GET",
      path: "/companion/v1/projects"
    });
    const legacyWorkspace = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/workspace"
    });
    const capableWorkspace = await encryptedRequest({
      baseUrl,
      capabilities: [COMPANION_CAPABILITY_PROJECT_IDENTITY],
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/workspace"
    });

    expect(legacyProjects.plain.body).toEqual({
      projects: [{ id: project.id, name: project.name, path: project.path }]
    });
    expect(capableProjects.plain.body).toEqual({ projects: [project] });
    expect(legacyWorkspace.plain.body).toMatchObject({
      workspace: {
        project: { id: project.id, name: project.name, path: project.path }
      }
    });
    expect(
      (legacyWorkspace.plain.body as { workspace: { project: unknown } }).workspace
        .project
    ).toEqual({ id: project.id, name: project.name, path: project.path });
    expect(capableWorkspace.plain.body).toMatchObject({ workspace: { project } });
  });

  it("never exposes stored worktree labels on existing companion routes", async () => {
    const allCapabilities = [
      COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES,
      COMPANION_CAPABILITY_PROJECT_COMMIT_SUBJECT,
      COMPANION_CAPABILITY_PROJECT_IDENTITY,
      COMPANION_CAPABILITY_PROJECT_SUMMARY_STATE,
      COMPANION_CAPABILITY_REPOSITORY_SCAN_STATE
    ];
    const labeledProject = {
      customLabel: "Checkout rework",
      id: "project-1",
      name: "agent",
      path: "/repo/agent",
      repositoryName: "Difftray",
      worktreeName: "codex/checkout"
    };
    const legacyProject = {
      id: "project-1",
      name: "agent",
      path: "/repo/agent"
    };
    const identityProject = {
      ...legacyProject,
      repositoryName: "Difftray",
      worktreeName: "codex/checkout"
    };
    const labeledWorkspace = { ...testWorkspace("project-1"), project: labeledProject };
    const { baseUrl } = await startServer({
      listProjectWorktrees: async () => [
        {
          branchName: "codex/checkout",
          customLabel: "Checkout rework",
          displayName: "Checkout rework",
          displayPath: "/repo/agent",
          headSha: "1".repeat(40),
          id: "worktree-1",
          locked: false,
          shortHeadSha: "1111111",
          state: "current"
        },
        {
          customLabel: "Detached work",
          displayName: "Detached work",
          displayPath: "/repo/detached",
          headSha: "2".repeat(40),
          id: "worktree-2",
          locked: true,
          shortHeadSha: "2222222",
          state: "available"
        },
        {
          customLabel: "Unknown head",
          displayName: "Unknown head",
          displayPath: "/repo/unknown",
          id: "worktree-3",
          locked: false,
          state: "open"
        }
      ],
      listRecentProjects: async () => [labeledProject],
      loadWorkspaceView: async () => labeledWorkspace,
      openProjectWorktree: async () => labeledProject,
      openRepositories: async () => ({ failures: [], openedProjects: [labeledProject] }),
      updateDiffTarget: async () => labeledWorkspace
    });

    for (const capabilities of [[], allCapabilities]) {
      const expectedProject = capabilities.length > 0 ? identityProject : legacyProject;
      const projects = await encryptedRequest({
        baseUrl,
        capabilities,
        logicalMethod: "GET",
        path: "/companion/v1/projects"
      });
      const opened = await encryptedRequest({
        baseUrl,
        body: { repositoryIds: ["repository-1"] },
        capabilities,
        logicalMethod: "POST",
        path: "/companion/v1/projects/open"
      });
      const worktreeOpen = await encryptedRequest({
        baseUrl,
        body: { worktreeId: "worktree-2" },
        capabilities,
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/worktrees/open"
      });
      const workspace = await encryptedRequest({
        baseUrl,
        capabilities,
        logicalMethod: "GET",
        path: "/companion/v1/projects/project-1/workspace"
      });
      const diffTarget = await encryptedRequest({
        baseUrl,
        body: { mode: "working_tree" },
        capabilities,
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/diff-target"
      });
      const worktrees = await encryptedRequest({
        baseUrl,
        capabilities,
        logicalMethod: "GET",
        path: "/companion/v1/projects/project-1/worktrees"
      });

      expect(projects.plain.body).toEqual({ projects: [expectedProject] });
      expect(opened.plain.body).toEqual({
        failures: [],
        openedProjects: [expectedProject]
      });
      expect(worktreeOpen.plain.body).toEqual({ project: expectedProject });
      expect(
        (workspace.plain.body as { workspace: { project: unknown } }).workspace.project
      ).toEqual(expectedProject);
      expect(
        (diffTarget.plain.body as { workspace: { project: unknown } }).workspace.project
      ).toEqual(expectedProject);
      expect(worktrees.plain.body).toEqual({
        worktrees: [
          {
            branchName: "codex/checkout",
            displayName: "codex/checkout",
            displayPath: "/repo/agent",
            headSha: "1".repeat(40),
            id: "worktree-1",
            locked: false,
            shortHeadSha: "1111111",
            state: "current"
          },
          {
            displayName: "Detached @ 2222222",
            displayPath: "/repo/detached",
            headSha: "2".repeat(40),
            id: "worktree-2",
            locked: true,
            shortHeadSha: "2222222",
            state: "available"
          },
          {
            displayName: "Detached worktree",
            displayPath: "/repo/unknown",
            id: "worktree-3",
            locked: false,
            state: "open"
          }
        ]
      });
    }
  });

  it("exposes worktree labels only to clients that negotiate them", async () => {
    const labeledProject = {
      customLabel: "Checkout rework",
      id: "project-1",
      name: "agent",
      path: "/repo/agent",
      repositoryName: "Difftray",
      worktreeName: "codex/checkout"
    };
    const labeledWorktree = {
      branchName: "codex/checkout",
      customLabel: "Checkout rework",
      displayName: "Checkout rework",
      displayPath: "/repo/agent",
      id: "worktree-1",
      locked: false,
      state: "current" as const
    };
    const { baseUrl } = await startServer({
      listProjectWorktrees: async () => [labeledWorktree],
      listRecentProjects: async () => [labeledProject],
      loadWorkspaceView: async () => ({
        ...testWorkspace("project-1"),
        project: labeledProject
      }),
      openProjectWorktree: async () => labeledProject,
      openRepositories: async () => ({ failures: [], openedProjects: [labeledProject] })
    });
    const capabilities = [
      COMPANION_CAPABILITY_PROJECT_IDENTITY,
      COMPANION_CAPABILITY_WORKTREE_LABELS
    ];

    const worktrees = await encryptedRequest({
      baseUrl,
      capabilities,
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/worktrees"
    });
    const projects = await encryptedRequest({
      baseUrl,
      capabilities,
      logicalMethod: "GET",
      path: "/companion/v1/projects"
    });
    const workspace = await encryptedRequest({
      baseUrl,
      capabilities,
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/workspace"
    });
    const opened = await encryptedRequest({
      baseUrl,
      body: { worktreeId: "worktree-1" },
      capabilities,
      logicalMethod: "POST",
      path: "/companion/v1/projects/project-1/worktrees/open"
    });
    const legacyWorktrees = await encryptedRequest({
      baseUrl,
      capabilities: [COMPANION_CAPABILITY_PROJECT_IDENTITY],
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/worktrees"
    });

    expect(worktrees.plain.body).toEqual({
      supportsLabels: true,
      worktrees: [labeledWorktree]
    });
    expect(projects.plain.body).toEqual({ projects: [labeledProject] });
    expect(
      (workspace.plain.body as { workspace: { project: unknown } }).workspace.project
    ).toEqual(labeledProject);
    expect(opened.plain.body).toEqual({ project: labeledProject });
    expect(legacyWorktrees.plain.body).toEqual({
      worktrees: [
        {
          branchName: "codex/checkout",
          displayName: "codex/checkout",
          displayPath: "/repo/agent",
          id: "worktree-1",
          locked: false,
          state: "current"
        }
      ]
    });
  });

  it("sets and resets a worktree label for negotiated clients", async () => {
    const worktree = {
      branchName: "codex/checkout",
      customLabel: "Checkout rework",
      displayName: "Checkout rework",
      displayPath: "/repo/agent",
      id: "worktree-1",
      locked: false,
      state: "available" as const
    };
    const setProjectWorktreeLabel = vi.fn(
      async (_projectId: string, body: { readonly label: string | null }) =>
        body.label === null
          ? {
              branchName: "codex/checkout",
              displayName: "codex/checkout",
              displayPath: "/repo/agent",
              id: "worktree-1",
              locked: false,
              state: "available" as const
            }
          : worktree
    );
    const { baseUrl } = await startServer({ setProjectWorktreeLabel });
    const request = (
      body: unknown,
      capabilities = [COMPANION_CAPABILITY_WORKTREE_LABELS]
    ) =>
      encryptedRequest({
        baseUrl,
        body,
        capabilities,
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/worktrees/label"
      });

    const set = await request({ label: "  Checkout rework ", worktreeId: "worktree-1" });
    const reset = await request({ label: null, worktreeId: "worktree-1" });

    expect(set.plain).toMatchObject({ body: { worktree }, status: 200 });
    expect(reset.plain.body).toEqual({
      worktree: expect.not.objectContaining({ customLabel: expect.anything() })
    });
    expect(setProjectWorktreeLabel).toHaveBeenNthCalledWith(1, "project-1", {
      label: "Checkout rework",
      worktreeId: "worktree-1"
    });
    expect(setProjectWorktreeLabel).toHaveBeenNthCalledWith(2, "project-1", {
      label: null,
      worktreeId: "worktree-1"
    });
  });

  it("rejects label mutations that are unnegotiated, malformed or unauthenticated", async () => {
    const setProjectWorktreeLabel = vi.fn();
    const { baseUrl } = await startServer({ setProjectWorktreeLabel });
    const path = "/companion/v1/projects/project-1/worktrees/label";

    const unnegotiated = await encryptedRequest({
      baseUrl,
      body: { label: "Label", worktreeId: "worktree-1" },
      logicalMethod: "POST",
      path
    });
    const blank = await encryptedRequest({
      baseUrl,
      body: { label: "   ", worktreeId: "worktree-1" },
      capabilities: [COMPANION_CAPABILITY_WORKTREE_LABELS],
      logicalMethod: "POST",
      path
    });
    const missingId = await encryptedRequest({
      baseUrl,
      body: { label: "Label" },
      capabilities: [COMPANION_CAPABILITY_WORKTREE_LABELS],
      logicalMethod: "POST",
      path
    });
    const plaintext = await fetch(`${baseUrl}${path}`, {
      body: JSON.stringify({ label: "Label", worktreeId: "worktree-1" }),
      headers: { "content-type": "application/json" },
      method: "POST"
    });

    expect(unnegotiated.plain.status).toBe(400);
    expect(blank.plain).toMatchObject({
      body: { error: { code: "bad_request" } },
      status: 400
    });
    expect(missingId.plain.status).toBe(400);
    expect(plaintext.status).toBe(401);
    expect(setProjectWorktreeLabel).not.toHaveBeenCalled();
  });

  it("maps unknown projects and stale or foreign targets to not_found", async () => {
    const setProjectWorktreeLabel = vi.fn(async () => {
      throw new ExpectedUnavailableWorktreeError(
        "Worktree belongs to a different repository."
      );
    });
    const unknown = await startServer({
      setProjectWorktreeLabel,
      storage: { ...testCompanionStorage(), getProject: () => null }
    });
    const stale = await startServer({ setProjectWorktreeLabel });
    const body = { label: "Label", worktreeId: "worktree-1" };
    const capabilities = [COMPANION_CAPABILITY_WORKTREE_LABELS];

    const unknownResponse = await encryptedRequest({
      baseUrl: unknown.baseUrl,
      body,
      capabilities,
      logicalMethod: "POST",
      path: "/companion/v1/projects/missing/worktrees/label"
    });
    expect(unknownResponse.plain.status).toBe(404);
    expect(setProjectWorktreeLabel).not.toHaveBeenCalled();

    const staleResponse = await encryptedRequest({
      baseUrl: stale.baseUrl,
      body,
      capabilities,
      logicalMethod: "POST",
      path: "/companion/v1/projects/project-1/worktrees/label"
    });
    expect(staleResponse.plain).toMatchObject({
      body: { error: { code: "not_found" } },
      status: 404
    });
  });

  it("rate limits label mutations like worktree opens", async () => {
    const { baseUrl } = await startServer({
      setProjectWorktreeLabel: async () => ({
        displayName: "main",
        displayPath: "/repo",
        id: "worktree-1",
        locked: false,
        state: "current"
      })
    });
    const statuses = [];
    for (let index = 0; index < 11; index += 1) {
      statuses.push(
        (
          await rawEncryptedRequest({
            baseUrl,
            body: { label: "Label", worktreeId: "worktree-1" },
            logicalMethod: "POST",
            path: `/companion/v1/projects/project-${String(index % 2)}/worktrees/label`
          })
        ).status
      );
    }

    expect(statuses.slice(0, 10).every((status) => status !== 429)).toBe(true);
    expect(statuses.at(10)).toBe(429);
  });

  it("only exposes the selected commit subject to clients that opt in", async () => {
    const project = {
      defaultCommitRef: "abc123",
      defaultCommitSubject: "Improve feed refresh",
      defaultDiffTargetMode: "commit" as const,
      id: "project-1",
      name: "Difftray",
      path: "/repo"
    };
    const listRecentProjects = vi.fn(async () => [project]);
    const { baseUrl } = await startServer({ listRecentProjects });

    const legacy = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects"
    });
    const capable = await encryptedRequest({
      baseUrl,
      capabilities: [COMPANION_CAPABILITY_PROJECT_COMMIT_SUBJECT],
      logicalMethod: "GET",
      path: "/companion/v1/projects"
    });

    expect(legacy.plain.body).toEqual({
      projects: [
        {
          defaultCommitRef: "abc123",
          defaultDiffTargetMode: "commit",
          id: "project-1",
          name: "Difftray",
          path: "/repo"
        }
      ]
    });
    expect(capable.plain.body).toEqual({ projects: [project] });
    expect(listRecentProjects).toHaveBeenNthCalledWith(1, {
      includeCommitSubject: false,
      summaryMode: "complete"
    });
    expect(listRecentProjects).toHaveBeenNthCalledWith(2, {
      includeCommitSubject: true,
      summaryMode: "complete"
    });
  });

  it("lists the approved repository catalog and opens opaque ids in a batch", async () => {
    const openRepositories = vi.fn(async () => ({
      failures: [{ reason: "missing" as const, repositoryId: "missing-id" }],
      openedProjects: [{ id: "project-2", name: "Catalog", path: "/catalog" }]
    }));
    const { baseUrl } = await startServer({
      listRepositoryCatalog: async () => [
        {
          displayPath: "/catalog",
          id: "opaque-id",
          name: "Catalog",
          state: "available"
        }
      ],
      isRepositoryCatalogScanPending: () => true,
      openRepositories
    });

    const listed = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/repositories"
    });
    const capableListed = await encryptedRequest({
      baseUrl,
      capabilities: [COMPANION_CAPABILITY_REPOSITORY_SCAN_STATE],
      logicalMethod: "GET",
      path: "/companion/v1/repositories"
    });
    const opened = await encryptedRequest({
      baseUrl,
      body: { repositoryIds: ["opaque-id", "missing-id"] },
      logicalMethod: "POST",
      path: "/companion/v1/projects/open"
    });

    expect(listed.plain.body).toMatchObject({
      repositories: [{ id: "opaque-id", state: "available" }]
    });
    expect(listed.plain.body).not.toHaveProperty("scanning");
    expect(capableListed.plain.body).toMatchObject({
      repositories: [{ id: "opaque-id", state: "available" }],
      scanning: true
    });
    expect(opened.plain.body).toMatchObject({
      failures: [{ reason: "missing", repositoryId: "missing-id" }],
      openedProjects: [{ id: "project-2" }]
    });
    expect(openRepositories).toHaveBeenCalledWith({
      repositoryIds: ["opaque-id", "missing-id"]
    });
  });

  it("closes an open project and reports projects that are no longer open", async () => {
    const closeProject = vi
      .fn<(projectId: string) => Promise<boolean>>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    const { baseUrl } = await startServer({ closeProject });

    const closed = await encryptedRequest({
      baseUrl,
      logicalMethod: "DELETE",
      path: "/companion/v1/projects/project-1"
    });
    const alreadyClosed = await encryptedRequest({
      baseUrl,
      logicalMethod: "DELETE",
      path: "/companion/v1/projects/project-1"
    });

    expect(closed.plain).toMatchObject({ body: { closed: true }, status: 200 });
    expect(alreadyClosed.plain).toMatchObject({
      body: { error: { code: "not_found" } },
      status: 404
    });
    expect(closeProject).toHaveBeenNthCalledWith(1, "project-1");
    expect(closeProject).toHaveBeenNthCalledWith(2, "project-1");
  });

  it("rejects paths and oversized repository batches before invoking desktop open", async () => {
    const openRepositories = vi.fn(async () => ({ failures: [], openedProjects: [] }));
    const { baseUrl } = await startServer({ openRepositories });
    const rawPath = await encryptedRequest({
      baseUrl,
      body: { paths: ["/private/repo"] },
      logicalMethod: "POST",
      path: "/companion/v1/projects/open"
    });
    const oversized = await encryptedRequest({
      baseUrl,
      body: { repositoryIds: Array.from({ length: 101 }, (_, index) => `id-${index}`) },
      logicalMethod: "POST",
      path: "/companion/v1/projects/open"
    });

    expect(rawPath.plain.status).toBe(400);
    expect(oversized.plain.status).toBe(400);
    expect(openRepositories).not.toHaveBeenCalled();
  });

  it("rejects plaintext access to authenticated routes", async () => {
    const { baseUrl } = await startServer();

    const response = await fetch(`${baseUrl}/companion/v1/projects`);

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "unauthorized", protocolVersion: 1 }
    });
  });

  it("returns plaintext 401 for revoked devices on authenticated routes", async () => {
    const { baseUrl } = await startServer({
      companionEnvelope: createCompanionEnvelopeVerifier({
        now: () => new Date("2026-07-02T12:01:00.000Z"),
        storage: testCompanionStorage({ revoked: true })
      })
    });
    const response = await rawEncryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects"
    });

    expect(response.status).toBe(401);
    expect(response.body).toMatchObject({
      error: { code: "unauthorized", protocolVersion: 1 }
    });
  });

  it("closes websocket connections that do not authenticate with an envelope", async () => {
    const { baseUrl } = await startServer();
    const socket = new WebSocket(
      `${baseUrl.replace("http:", "ws:")}/companion/v1/events`
    );

    await waitForSocketOpen(socket);
    socket.send(JSON.stringify({ kind: "auth" }));

    await expect(waitForSocketClose(socket)).resolves.toBe(1008);
  });

  it("replays a project-list invalidation after hello for older protocol-v1 clients", async () => {
    const projects = deferredProjectList();
    const { baseUrl } = await startServer({
      listRecentProjects: async () => projects.promise
    });
    const socket = new WebSocket(
      `${baseUrl.replace("http:", "ws:")}/companion/v1/events`
    );

    await waitForSocketOpen(socket);
    const helloMessage = waitForSocketMessage(socket);
    socket.send(
      JSON.stringify(
        sealEnvelope({
          devicePublicKey,
          plaintext: { kind: "auth", ts: "2026-07-02T12:00:00.000Z" },
          recipientPublicKey: serverPublicKey,
          senderSecretKey: deviceSecretKey
        })
      )
    );

    expect(openServerEventEnvelope(await helloMessage)).toMatchObject({ kind: "hello" });

    const refreshMessage = waitForSocketMessage(socket);
    projects.resolve([
      {
        id: "project-1",
        name: "Difftray",
        path: "/repo"
      }
    ]);

    expect(openServerEventEnvelope(await refreshMessage)).toEqual({
      kind: "workspace_changed",
      projectId: "project-1",
      reason: "filesystem"
    });

    socket.close();
  });

  it("replays a project-list invalidation after hello when no project is current", async () => {
    const projects = deferredProjectList();
    const { baseUrl } = await startServer({
      listRecentProjects: async () => projects.promise
    });
    const socket = new WebSocket(
      `${baseUrl.replace("http:", "ws:")}/companion/v1/events`
    );

    await waitForSocketOpen(socket);
    const helloMessage = waitForSocketMessage(socket);
    socket.send(
      JSON.stringify(
        sealEnvelope({
          devicePublicKey,
          plaintext: { kind: "auth", ts: "2026-07-02T12:00:00.000Z" },
          recipientPublicKey: serverPublicKey,
          senderSecretKey: deviceSecretKey
        })
      )
    );

    expect(openServerEventEnvelope(await helloMessage)).toMatchObject({ kind: "hello" });

    const refreshMessage = waitForSocketMessage(socket);
    projects.resolve([]);
    expect(openServerEventEnvelope(await refreshMessage)).toEqual({
      kind: "workspace_changed",
      projectId: "__difftray_no_current_project__",
      reason: "filesystem"
    });

    socket.close();
  });

  it("authenticates websocket connections and seals broadcast frames per device", async () => {
    const projects = deferredProjectList();
    const { baseUrl, server } = await startServer({
      listRecentProjects: async () => projects.promise
    });
    const socket = new WebSocket(
      `${baseUrl.replace("http:", "ws:")}/companion/v1/events`
    );

    await waitForSocketOpen(socket);
    const helloMessage = waitForSocketMessage(socket);
    socket.send(
      JSON.stringify(
        sealEnvelope({
          devicePublicKey,
          plaintext: { kind: "auth", ts: "2026-07-02T12:00:00.000Z" },
          recipientPublicKey: serverPublicKey,
          senderSecretKey: deviceSecretKey
        })
      )
    );

    const helloWire = await helloMessage;
    expect(helloWire).not.toContain("hello");
    expect(openServerEventEnvelope(helloWire)).toEqual({
      kind: "hello",
      protocolVersion: 1,
      serverName: "Test Mac"
    });
    const refreshMessage = waitForSocketMessage(socket);
    projects.resolve([]);
    expect(openServerEventEnvelope(await refreshMessage)).toEqual({
      kind: "workspace_changed",
      projectId: "__difftray_no_current_project__",
      reason: "filesystem"
    });

    const eventMessage = waitForSocketMessage(socket);
    server.broadcast({
      kind: "workspace_changed",
      projectId: "project-1",
      reason: "filesystem"
    });
    const eventWire = await eventMessage;

    expect(eventWire).not.toContain("workspace_changed");
    expect(eventWire).not.toContain("project-1");
    expect(openServerEventEnvelope(eventWire)).toEqual({
      kind: "workspace_changed",
      projectId: "project-1",
      reason: "filesystem"
    });

    socket.close();
  });

  it("notifies and disconnects an authenticated websocket when its device is revoked", async () => {
    const projects = deferredProjectList();
    const { baseUrl, server } = await startServer({
      listRecentProjects: async () => projects.promise
    });
    const socket = new WebSocket(
      `${baseUrl.replace("http:", "ws:")}/companion/v1/events`
    );

    await waitForSocketOpen(socket);
    const helloMessage = waitForSocketMessage(socket);
    socket.send(
      JSON.stringify(
        sealEnvelope({
          devicePublicKey,
          plaintext: { kind: "auth", ts: "2026-07-02T12:00:00.000Z" },
          recipientPublicKey: serverPublicKey,
          senderSecretKey: deviceSecretKey
        })
      )
    );
    await helloMessage;
    const refreshMessage = waitForSocketMessage(socket);
    projects.resolve([]);
    expect(openServerEventEnvelope(await refreshMessage)).toEqual({
      kind: "workspace_changed",
      projectId: "__difftray_no_current_project__",
      reason: "filesystem"
    });

    const stillConnectedMessage = waitForSocketMessage(socket);
    server.revokeDevice("other-device");
    server.broadcast({
      kind: "workspace_changed",
      projectId: "project-1",
      reason: "filesystem"
    });
    expect(openServerEventEnvelope(await stillConnectedMessage)).toEqual({
      kind: "workspace_changed",
      projectId: "project-1",
      reason: "filesystem"
    });

    const revokedMessage = waitForSocketMessage(socket);
    const closeCode = waitForSocketClose(socket);
    server.revokeDevice("device-1");

    expect(openServerEventEnvelope(await revokedMessage)).toEqual({
      kind: "device_revoked"
    });
    await expect(closeCode).resolves.toBe(1008);
  });

  it("notifies a previously revoked device when it authenticates again", async () => {
    const { baseUrl } = await startServer({
      companionEnvelope: createCompanionEnvelopeVerifier({
        now: () => new Date("2026-07-02T12:00:00.000Z"),
        storage: testCompanionStorage({ revoked: true })
      })
    });
    const socket = new WebSocket(
      `${baseUrl.replace("http:", "ws:")}/companion/v1/events`
    );

    await waitForSocketOpen(socket);
    const revokedMessage = waitForSocketMessage(socket);
    const closeCode = waitForSocketClose(socket);
    socket.send(
      JSON.stringify(
        sealEnvelope({
          devicePublicKey,
          plaintext: { kind: "auth", ts: "2026-07-02T12:00:00.000Z" },
          recipientPublicKey: serverPublicKey,
          senderSecretKey: deviceSecretKey
        })
      )
    );

    expect(openServerEventEnvelope(await revokedMessage)).toEqual({
      kind: "device_revoked"
    });
    await expect(closeCode).resolves.toBe(1008);
  });

  it("never answers with a workspace read that started before a selection change", async () => {
    type Workspace = Awaited<ReturnType<CompanionDeps["loadWorkspaceView"]>>;
    let generation = 0;
    const loads: { generation: number; resolve: (workspace: Workspace) => void }[] = [];
    const workspaceAt = (sha: string): Workspace => ({
      ...testWorkspace("project-1"),
      reviewTarget: { ...testWorkspace("project-1").reviewTarget, headSha: sha }
    });
    const { baseUrl } = await startServer({
      loadWorkspaceView: () =>
        new Promise<Workspace>((resolve) => {
          loads.push({ generation, resolve });
        }),
      selectionGeneration: () => generation
    });
    const read = () =>
      encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: "/companion/v1/projects/project-1/workspace"
      });
    const headSha = (response: Awaited<ReturnType<typeof read>>) =>
      (response.plain.body as { workspace: Workspace }).workspace.reviewTarget.headSha;

    const before = read();
    await waitFor(() => loads.length === 1);
    generation += 1;
    const after = read();
    await waitFor(() => loads.length === 2);
    loads[0]?.resolve(workspaceAt("old"));
    await delay(50);
    loads[1]?.resolve(workspaceAt("new"));

    // The stale read retries once and joins the read that started after the change.
    expect(headSha(await before)).toBe("new");
    expect(headSha(await after)).toBe("new");
    expect(loads.map((load) => load.generation)).toEqual([0, 1]);
  });

  it("reads again while the selection keeps changing, at most three loads per request", async () => {
    type Workspace = Awaited<ReturnType<CompanionDeps["loadWorkspaceView"]>>;
    let generation = 0;
    const loads: { generation: number; resolve: (workspace: Workspace) => void }[] = [];
    const workspaceAt = (sha: string): Workspace => ({
      ...testWorkspace("project-1"),
      reviewTarget: { ...testWorkspace("project-1").reviewTarget, headSha: sha }
    });
    const { baseUrl } = await startServer({
      loadWorkspaceView: () =>
        new Promise<Workspace>((resolve) => {
          loads.push({ generation, resolve });
        }),
      selectionGeneration: () => generation
    });
    const read = () =>
      encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: "/companion/v1/projects/project-1/workspace"
      });
    const headSha = (response: Awaited<ReturnType<typeof read>>) =>
      (response.plain.body as { workspace: Workspace }).workspace.reviewTarget.headSha;

    // A second change during the retry reads once more.
    const settled = read();
    await waitFor(() => loads.length === 1);
    generation += 1;
    loads[0]?.resolve(workspaceAt("first"));
    await waitFor(() => loads.length === 2);
    generation += 1;
    loads[1]?.resolve(workspaceAt("second"));
    await waitFor(() => loads.length === 3);
    loads[2]?.resolve(workspaceAt("third"));
    expect(headSha(await settled)).toBe("third");
    expect(loads.map((load) => load.generation)).toEqual([0, 1, 2]);

    // A selection that never settles stops after three loads with the latest one.
    const bounded = read();
    await waitFor(() => loads.length === 4);
    for (const index of [3, 4, 5]) {
      generation += 1;
      loads[index]?.resolve(workspaceAt(`load-${String(index)}`));
      if (index < 5) await waitFor(() => loads.length === index + 2);
    }
    expect(headSha(await bounded)).toBe("load-5");
    await delay(50);
    expect(loads).toHaveLength(6);
  });

  it("coalesces concurrent workspace loads per project", async () => {
    let loadCount = 0;
    let resolveWorkspace:
      | ((workspace: Awaited<ReturnType<CompanionDeps["loadWorkspaceView"]>>) => void)
      | undefined;
    const workspacePromise = new Promise<
      Awaited<ReturnType<CompanionDeps["loadWorkspaceView"]>>
    >((resolve) => {
      resolveWorkspace = resolve;
    });
    const { baseUrl } = await startServer({
      loadWorkspaceView: async (projectId) => {
        loadCount += 1;

        return await workspacePromise.then((workspace) => ({
          ...workspace,
          project: { ...workspace.project, id: projectId }
        }));
      }
    });

    const workspaceRequests = Promise.all([
      encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: "/companion/v1/projects/project-1/workspace"
      }),
      encryptedRequest({
        baseUrl,
        logicalMethod: "GET",
        path: "/companion/v1/projects/project-1/comments"
      })
    ]);

    await waitFor(() => loadCount === 1);
    await delay(50);
    expect(loadCount).toBe(1);
    resolveWorkspace?.(testWorkspace("project-1"));
    const responses = await workspaceRequests;

    expect(loadCount).toBe(1);
    expect(responses.map((response) => response.plain.status)).toEqual([200, 200]);
  });

  it("returns sealed internal errors when authenticated route handlers fail", async () => {
    const { baseUrl } = await startServer({
      loadWorkspaceView: async () => {
        throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
      }
    });

    const response = await encryptedRequest({
      baseUrl,
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/workspace"
    });

    expect(response.wireStatus).toBe(500);
    expect(response.plain.status).toBe(500);
    expect(response.plain.body).toMatchObject({
      error: {
        code: "internal",
        protocolVersion: COMPANION_PROTOCOL_VERSION
      }
    });
  });

  it("maps missing comments to not_found on delete", async () => {
    const { baseUrl } = await startServer({
      deleteComment: async () => false
    });

    const response = await encryptedRequest({
      baseUrl,
      logicalMethod: "DELETE",
      path: "/companion/v1/comments/comment-1"
    });

    expect(response.wireStatus).toBe(404);
    expect(response.plain.body).toMatchObject({
      error: { code: "not_found", protocolVersion: 1 }
    });
  });
});

describe("companion file comments and review notes", () => {
  const fileComment = {
    body: "Split this file.",
    createdAt: "2026-07-02T12:00:00.000Z",
    diffHash: "diff-hash",
    id: "file-comment-1",
    path: "src/app.ts",
    updatedAt: "2026-07-02T12:00:00.000Z"
  };
  const reviewNote = {
    body: "Keep the API stable.",
    createdAt: "2026-07-02T12:00:00.000Z",
    updatedAt: "2026-07-02T12:00:00.000Z"
  };
  const lineComment = {
    body: "Rename this.",
    createdAt: "2026-07-02T12:00:00.000Z",
    diffHash: "diff-hash",
    id: "comment-1",
    lineEnd: 1,
    lineStart: 1,
    path: "src/app.ts",
    side: "additions" as const,
    updatedAt: "2026-07-02T12:00:00.000Z"
  };
  const legacyWorkspaceKeys = [
    "comments",
    "files",
    "progress",
    "project",
    "reviewTarget"
  ];

  function workspaceWithFeedback(projectId: string) {
    return {
      ...testWorkspace(projectId),
      comments: [lineComment],
      fileComments: [fileComment],
      reviewNote
    };
  }

  it("only exposes file comments and review notes to clients that opt in", async () => {
    const { baseUrl } = await startServer({
      loadWorkspaceView: async (projectId) => workspaceWithFeedback(projectId),
      updateDiffTarget: async (projectId) => workspaceWithFeedback(projectId)
    });
    const capabilities = [COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES];

    for (const request of [
      { logicalMethod: "GET", path: "/companion/v1/projects/project-1/workspace" },
      {
        body: { mode: "working_tree" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/diff-target"
      }
    ]) {
      const legacy = await encryptedRequest({ baseUrl, ...request });
      const capable = await encryptedRequest({ baseUrl, capabilities, ...request });
      const legacyWorkspace = (legacy.plain.body as { workspace: object }).workspace;

      expect(Object.keys(legacyWorkspace).sort()).toEqual(legacyWorkspaceKeys);
      expect(Object.keys(legacyWorkspace)).not.toContain("fileComments");
      expect(Object.keys(legacyWorkspace)).not.toContain("reviewNote");
      expect(capable.plain.body).toMatchObject({
        workspace: { fileComments: [fileComment], reviewNote }
      });
    }
  });

  it("only flags since-review files to clients that opt in", async () => {
    const workspaceWithSince = (projectId: string) => {
      const workspace = testWorkspace(projectId);
      const [first, ...rest] = workspace.files;
      if (!first) throw new Error("test workspace has no file");
      return {
        ...workspace,
        files: [{ ...first, sinceReviewAvailable: true as const }, ...rest]
      };
    };
    const { baseUrl } = await startServer({
      loadWorkspaceView: async (projectId) => workspaceWithSince(projectId),
      updateDiffTarget: async (projectId) => workspaceWithSince(projectId)
    });

    for (const request of [
      { logicalMethod: "GET", path: "/companion/v1/projects/project-1/workspace" },
      {
        body: { mode: "working_tree" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/diff-target"
      }
    ]) {
      const legacy = await encryptedRequest({ baseUrl, ...request });
      const capable = await encryptedRequest({
        baseUrl,
        capabilities: [COMPANION_CAPABILITY_REVIEW_SINCE],
        ...request
      });
      const legacyFile = (
        legacy.plain.body as { workspace: { files: readonly object[] } }
      ).workspace.files[0];
      const capableFile = (
        capable.plain.body as { workspace: { files: readonly object[] } }
      ).workspace.files[0];

      expect(legacyFile).toBeDefined();
      expect(Object.keys(legacyFile ?? {})).not.toContain("sinceReviewAvailable");
      expect(capableFile).toMatchObject({ sinceReviewAvailable: true });
    }
  });

  it("never sends the desktop-only followedCommit, whatever the capabilities", async () => {
    const workspaceWithFollow = (projectId: string) => ({
      ...workspaceWithFeedback(projectId),
      followedCommit: { fromShortSha: "aaaaaaaaaaaa", toShortSha: "bbbbbbbbbbbb" }
    });
    const { baseUrl } = await startServer({
      loadWorkspaceView: async (projectId) => workspaceWithFollow(projectId),
      updateDiffTarget: async (projectId) => workspaceWithFollow(projectId)
    });
    const capabilities = [
      COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES,
      COMPANION_CAPABILITY_PROJECT_COMMIT_SUBJECT,
      COMPANION_CAPABILITY_PROJECT_IDENTITY,
      COMPANION_CAPABILITY_PROJECT_SUMMARY_STATE,
      COMPANION_CAPABILITY_REPOSITORY_SCAN_STATE,
      COMPANION_CAPABILITY_WORKTREE_LABELS
    ];

    for (const request of [
      { logicalMethod: "GET", path: "/companion/v1/projects/project-1/workspace" },
      {
        body: { mode: "working_tree" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/diff-target"
      }
    ]) {
      for (const requestCapabilities of [[], capabilities]) {
        const response = await encryptedRequest({
          baseUrl,
          capabilities: requestCapabilities,
          ...request
        });
        const workspace = (response.plain.body as { workspace: object }).workspace;

        expect(Object.keys(workspace)).not.toContain("followedCommit");
      }
    }
  });

  it("never sends outdated comments or the outdated key, whatever the capabilities", async () => {
    const outdatedLineComment = {
      ...lineComment,
      id: "comment-outdated",
      outdated: {
        excerpt: [{ kind: "commented" as const, lineNumber: 1, text: "old" }]
      }
    };
    const outdatedFileComment = {
      ...fileComment,
      id: "file-comment-outdated",
      outdated: { patch: ["@@ -1 +1 @@"] }
    };
    const workspaceWithOutdated = (projectId: string) => ({
      ...workspaceWithFeedback(projectId),
      comments: [lineComment, outdatedLineComment],
      fileComments: [fileComment, outdatedFileComment],
      followedCommit: { fromShortSha: "aaaaaaaaaaaa", toShortSha: "bbbbbbbbbbbb" }
    });
    const { baseUrl } = await startServer({
      loadWorkspaceView: async (projectId) => workspaceWithOutdated(projectId),
      updateComment: async () => outdatedLineComment,
      updateDiffTarget: async (projectId) => workspaceWithOutdated(projectId),
      updateFileComment: async () => outdatedFileComment
    });
    const capabilities = [
      COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES,
      COMPANION_CAPABILITY_PROJECT_COMMIT_SUBJECT,
      COMPANION_CAPABILITY_PROJECT_IDENTITY,
      COMPANION_CAPABILITY_PROJECT_SUMMARY_STATE,
      COMPANION_CAPABILITY_REPOSITORY_SCAN_STATE,
      COMPANION_CAPABILITY_WORKTREE_LABELS
    ];
    const request = (input: {
      readonly body?: unknown;
      readonly logicalMethod: string;
      readonly path: string;
    }) => encryptedRequest({ baseUrl, capabilities, ...input });

    for (const workspaceRequest of [
      { logicalMethod: "GET", path: "/companion/v1/projects/project-1/workspace" },
      {
        body: { mode: "working_tree" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/diff-target"
      }
    ]) {
      const response = await request(workspaceRequest);
      const workspace = (
        response.plain.body as {
          workspace: { comments: unknown[]; fileComments: unknown[] };
        }
      ).workspace;

      expect(workspace.comments).toEqual([lineComment]);
      expect(workspace.fileComments).toEqual([fileComment]);
      expect(JSON.stringify(response.plain.body)).not.toContain('"outdated"');
    }

    const comments = await request({
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/comments"
    });
    expect(comments.plain.body).toEqual({ comments: [lineComment] });

    const updatedComment = await request({
      body: { body: "Updated." },
      logicalMethod: "PATCH",
      path: "/companion/v1/comments/comment-outdated"
    });
    expect(updatedComment.plain.body).toEqual({
      comment: { ...lineComment, id: "comment-outdated" }
    });

    const updatedFileComment = await request({
      body: { body: "Updated." },
      logicalMethod: "PATCH",
      path: "/companion/v1/file-comments/file-comment-outdated"
    });
    expect(updatedFileComment.plain.body).toEqual({
      fileComment: { ...fileComment, id: "file-comment-outdated" }
    });

    for (const response of [comments, updatedComment, updatedFileComment]) {
      expect(JSON.stringify(response.plain.body)).not.toContain('"outdated"');
    }
  });

  it("keeps the comments route line-only", async () => {
    const { baseUrl } = await startServer({
      loadWorkspaceView: async (projectId) => workspaceWithFeedback(projectId)
    });

    const response = await encryptedRequest({
      baseUrl,
      capabilities: [COMPANION_CAPABILITY_FILE_COMMENTS_REVIEW_NOTES],
      logicalMethod: "GET",
      path: "/companion/v1/projects/project-1/comments"
    });

    expect(response.plain.body).toEqual({ comments: [lineComment] });
  });

  it("routes file comment and review note mutations to their deps", async () => {
    const createFileComment = vi.fn(async () => fileComment);
    const updateFileComment = vi.fn(async () => fileComment);
    const deleteFileComment = vi.fn(async () => true);
    const saveReviewNote = vi.fn(async () => reviewNote);
    const setReviewNoteDismissed = vi.fn(async () => ({
      ...reviewNote,
      dismissedAt: "2026-07-02T12:01:00.000Z"
    }));
    const deleteReviewNote = vi.fn(async () => true);
    const { baseUrl } = await startServer({
      createFileComment,
      deleteFileComment,
      deleteReviewNote,
      saveReviewNote,
      setReviewNoteDismissed,
      updateFileComment
    });

    const responses = await Promise.all([
      encryptedRequest({
        baseUrl,
        body: {
          body: "Split this file.",
          diffHash: "diff-hash",
          path: "src/app.ts",
          reviewTargetId: "target-1"
        },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/file-comments"
      }),
      encryptedRequest({
        baseUrl,
        body: { body: "Updated." },
        logicalMethod: "PATCH",
        path: "/companion/v1/file-comments/file-comment-1"
      }),
      encryptedRequest({
        baseUrl,
        logicalMethod: "DELETE",
        path: "/companion/v1/file-comments/file-comment-1"
      }),
      encryptedRequest({
        baseUrl,
        body: { body: "Keep the API stable.", reviewTargetId: "target-1" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note"
      }),
      encryptedRequest({
        baseUrl,
        body: { dismissed: true, reviewTargetId: "target-1" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note/dismissal"
      }),
      encryptedRequest({
        baseUrl,
        body: { reviewTargetId: "target-1" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note/delete"
      })
    ]);

    expect(responses.map((response) => response.plain.status)).toEqual([
      200, 200, 200, 200, 200, 200
    ]);
    expect(responses.map((response) => response.plain.body)).toEqual([
      { fileComment },
      { fileComment },
      { deleted: true },
      { reviewNote },
      { reviewNote: { ...reviewNote, dismissedAt: "2026-07-02T12:01:00.000Z" } },
      { deleted: true }
    ]);
    expect(createFileComment).toHaveBeenCalledWith({
      body: "Split this file.",
      diffHash: "diff-hash",
      path: "src/app.ts",
      projectId: "project-1",
      reviewTargetId: "target-1"
    });
    expect(updateFileComment).toHaveBeenCalledWith({
      body: "Updated.",
      commentId: "file-comment-1"
    });
    expect(deleteFileComment).toHaveBeenCalledWith("file-comment-1");
    expect(saveReviewNote).toHaveBeenCalledWith({
      body: "Keep the API stable.",
      projectId: "project-1",
      reviewTargetId: "target-1"
    });
    expect(setReviewNoteDismissed).toHaveBeenCalledWith({
      dismissed: true,
      projectId: "project-1",
      reviewTargetId: "target-1"
    });
    expect(deleteReviewNote).toHaveBeenCalledWith({
      projectId: "project-1",
      reviewTargetId: "target-1"
    });
  });

  it("rejects bad and oversized bodies", async () => {
    const { baseUrl } = await startServer();
    const longBody = "x".repeat(20_001);

    const responses = await Promise.all([
      encryptedRequest({
        baseUrl,
        body: { body: "x", path: "src/app.ts", reviewTargetId: "target-1" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/file-comments"
      }),
      encryptedRequest({
        baseUrl,
        body: { dismissed: "yes", reviewTargetId: "target-1" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note/dismissal"
      }),
      encryptedRequest({
        baseUrl,
        body: {},
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note/delete"
      }),
      encryptedRequest({
        baseUrl,
        body: {
          body: longBody,
          diffHash: "diff-hash",
          path: "src/app.ts",
          reviewTargetId: "target-1"
        },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/file-comments"
      }),
      encryptedRequest({
        baseUrl,
        body: { body: longBody },
        logicalMethod: "PATCH",
        path: "/companion/v1/file-comments/file-comment-1"
      }),
      encryptedRequest({
        baseUrl,
        body: { body: longBody, reviewTargetId: "target-1" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note"
      })
    ]);

    expect(responses.map((response) => response.plain.status)).toEqual([
      400, 400, 400, 400, 400, 400
    ]);
    for (const response of responses.slice(3)) {
      expect(response.plain.body).toMatchObject({
        error: { code: "bad_request", message: "Comment body is too long" }
      });
    }
  });

  it("rejects empty comment and note bodies with bad_request", async () => {
    const { baseUrl } = await startServer();
    const requests = [
      {
        body: {
          body: "   ",
          diffHash: "diff-hash",
          path: "src/app.ts",
          reviewTargetId: "target-1"
        },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/file-comments"
      },
      {
        body: { body: "\n\t" },
        logicalMethod: "PATCH",
        path: "/companion/v1/file-comments/file-comment-1"
      },
      {
        body: { body: "", reviewTargetId: "target-1" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note"
      },
      {
        body: {
          body: " ",
          diffHash: "diff-hash",
          lineEnd: 1,
          lineStart: 1,
          path: "src/app.ts",
          reviewTargetId: "target-1",
          side: "additions"
        },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/comments"
      },
      {
        body: { body: " " },
        logicalMethod: "PATCH",
        path: "/companion/v1/comments/comment-1"
      }
    ];

    const responses = await Promise.all(
      requests.map((request) => encryptedRequest({ baseUrl, ...request }))
    );

    for (const response of responses) {
      expect(response.plain.status).toBe(400);
      expect(response.plain.body).toMatchObject({
        error: { code: "bad_request", message: "Comment body is required" }
      });
    }
  });

  it("maps missing file comments and notes to not_found", async () => {
    const { baseUrl } = await startServer({
      deleteFileComment: async () => false,
      deleteReviewNote: async () => false,
      setReviewNoteDismissed: async () => null,
      updateFileComment: async () => null
    });

    const responses = await Promise.all([
      encryptedRequest({
        baseUrl,
        body: { body: "Updated." },
        logicalMethod: "PATCH",
        path: "/companion/v1/file-comments/missing"
      }),
      encryptedRequest({
        baseUrl,
        logicalMethod: "DELETE",
        path: "/companion/v1/file-comments/missing"
      }),
      encryptedRequest({
        baseUrl,
        body: { dismissed: false, reviewTargetId: "target-1" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note/dismissal"
      }),
      encryptedRequest({
        baseUrl,
        body: { reviewTargetId: "target-1" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note/delete"
      })
    ]);

    expect(responses.map((response) => response.plain.status)).toEqual([
      404, 404, 404, 404
    ]);
    expect(responses.map((response) => response.plain.body)).toMatchObject([
      { error: { code: "not_found", message: "File comment not found" } },
      { error: { code: "not_found", message: "File comment not found" } },
      { error: { code: "not_found", message: "Review note not found" } },
      { error: { code: "not_found", message: "Review note not found" } }
    ]);
  });

  it("maps stale review targets to stale_diff", async () => {
    const stale = async () => {
      throw new StaleReviewTargetError("stale_diff");
    };
    const { baseUrl } = await startServer({
      createFileComment: stale,
      deleteFileComment: stale,
      deleteReviewNote: stale,
      saveReviewNote: stale,
      setReviewNoteDismissed: stale,
      updateFileComment: stale
    });

    const responses = await Promise.all([
      encryptedRequest({
        baseUrl,
        body: { body: "x", diffHash: "old", path: "src/app.ts", reviewTargetId: "old" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/file-comments"
      }),
      encryptedRequest({
        baseUrl,
        body: { body: "x" },
        logicalMethod: "PATCH",
        path: "/companion/v1/file-comments/file-comment-1"
      }),
      encryptedRequest({
        baseUrl,
        logicalMethod: "DELETE",
        path: "/companion/v1/file-comments/file-comment-1"
      }),
      encryptedRequest({
        baseUrl,
        body: { body: "x", reviewTargetId: "old" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note"
      }),
      encryptedRequest({
        baseUrl,
        body: { dismissed: true, reviewTargetId: "old" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note/dismissal"
      }),
      encryptedRequest({
        baseUrl,
        body: { reviewTargetId: "old" },
        logicalMethod: "POST",
        path: "/companion/v1/projects/project-1/review-note/delete"
      })
    ]);

    expect(responses.map((response) => response.plain.status)).toEqual([
      409, 409, 409, 409, 409, 409
    ]);
    for (const response of responses) {
      expect(response.plain.body).toMatchObject({
        error: { code: "stale_diff", message: "Displayed diff is stale" }
      });
    }
  });
});

function deferredProjectList(): {
  readonly promise: Promise<Awaited<ReturnType<CompanionDeps["listRecentProjects"]>>>;
  readonly resolve: (
    projects: Awaited<ReturnType<CompanionDeps["listRecentProjects"]>>
  ) => void;
} {
  let resolve!: (
    projects: Awaited<ReturnType<CompanionDeps["listRecentProjects"]>>
  ) => void;
  const promise = new Promise<Awaited<ReturnType<CompanionDeps["listRecentProjects"]>>>(
    (promiseResolve) => {
      resolve = promiseResolve;
    }
  );

  return { promise, resolve };
}

async function startServer(
  overrides: Partial<CompanionDeps> = {}
): Promise<StartedServer> {
  const server = createCompanionServer({
    companionAuth: {
      approvePairRequest: () => ({ reason: "not_found", status: "rejected" }),
      cancelPairing: () => undefined,
      denyPairRequest: () => ({ reason: "not_found", status: "rejected" }),
      getActivePairingSession: () => null,
      getPairRequestStatus: () => ({ reason: "not_found", status: "rejected" }),
      listPendingPairRequests: () => [],
      pairDevice: () => ({ reason: "pairing_expired", status: "rejected" }),
      startPairing: () => ({
        code: "000000",
        expiresAt: "2026-07-02T12:05:00.000Z",
        secret: "test-secret"
      })
    },
    companionEnvelope: createCompanionEnvelopeVerifier({
      now: () => new Date("2026-07-02T12:01:00.000Z"),
      storage: testCompanionStorage()
    }),
    commentsReport: async () => "",
    closeProject: async () => false,
    isProjectAvailable: async () => true,
    createComment: async () => {
      throw new Error("not implemented in test");
    },
    createFileComment: async () => {
      throw new Error("not implemented in test");
    },
    deleteComment: async () => false,
    deleteFileComment: async () => false,
    deleteReviewNote: async () => false,
    listBranchRefs: async () => [],
    listRecentCommits: async () => [],
    listRecentProjects: async () => [],
    listServerAddresses: () => [],
    listRepositoryCatalog: async () => [],
    listProjectWorktreeAvailability: async () => [],
    listProjectWorktrees: async () => [],
    openProjectWorktree: async () => {
      throw new Error("Worktree not found");
    },
    openRepositories: async () => ({ failures: [], openedProjects: [] }),
    loadReviewedBaseline: async () => null,
    loadFileDiff: async () => {
      throw new Error("unexpected loadFileDiff call");
    },
    loadFileImage: async () => {
      throw new Error("unexpected loadFileImage call");
    },
    loadWorkspaceView: async (projectId) => testWorkspace(projectId),
    markReviewed: async () => ({
      marked: true,
      workspaceSummary: {
        files: [],
        progress: { reviewedVisibleFiles: 0, totalVisibleReviewableFiles: 0 }
      }
    }),
    notifyDesktopRenderer: () => undefined,
    revokeDevice: vi.fn(),
    saveReviewNote: async () => {
      throw new Error("not implemented in test");
    },
    serverIdentity: () => ({
      appVersion: "0.0.0-test",
      serverId: "server-test",
      serverName: "Test Mac",
      serverPublicKey
    }),
    setProjectWorktreeLabel: async () => {
      throw new Error("unexpected setProjectWorktreeLabel call");
    },
    setReviewNoteDismissed: async () => null,
    storage: testCompanionStorage(),
    unmarkReviewed: async () => ({
      unmarked: true,
      workspaceSummary: {
        files: [],
        progress: { reviewedVisibleFiles: 0, totalVisibleReviewableFiles: 0 }
      }
    }),
    updateComment: async () => null,
    updateFileComment: async () => null,
    updateDiffTarget: async () => {
      throw new Error("not implemented in test");
    },
    ...overrides
  });
  const { port } = await server.start(0);
  const address = (server as unknown as { readonly httpServer?: Server }).httpServer;
  expect(address).toBeUndefined();
  const started = { baseUrl: `http://127.0.0.1:${port}`, server };
  startedServers.push(started);

  return started;
}

function testWorkspace(
  projectId: string
): Awaited<ReturnType<CompanionDeps["loadWorkspaceView"]>> {
  return {
    comments: [],
    files: [
      {
        additions: 1,
        deletions: 0,
        diffHash: "diff-hash",
        diffLoaded: false,
        generated: false,
        invalidated: false,
        path: "src/app.ts",
        reviewable: true,
        reviewed: false,
        status: "modified",
        visible: true
      }
    ],
    progress: {
      reviewedVisibleFiles: 0,
      totalVisibleReviewableFiles: 1
    },
    project: {
      id: projectId,
      name: "Project",
      path: "/tmp/project"
    },
    reviewTarget: {
      headSha: "head-sha",
      id: "target-1",
      kind: "working_tree"
    }
  };
}

function testCompanionStorage(
  options: { readonly revoked?: boolean } = {}
): CompanionDeps["storage"] {
  return {
    findCompanionDeviceByPublicKey: (publicKey: string) =>
      publicKey === devicePublicKey
        ? {
            createdAt: "2026-07-02T12:00:00.000Z",
            id: "device-1",
            name: "Phone",
            platform: "ios",
            publicKey: devicePublicKey,
            ...(options.revoked ? { revokedAt: "2026-07-02T12:00:30.000Z" } : {})
          }
        : null,
    getCompanionServerKeyPair: () => ({
      publicKey: serverPublicKey,
      secretKey: serverSecretKey
    }),
    getProject: (id: string) =>
      id === "project-1"
        ? {
            createdAt: "2026-07-02T12:00:00.000Z",
            id,
            name: "Project",
            path: "/tmp/project",
            updatedAt: "2026-07-02T12:00:00.000Z"
          }
        : null,
    touchCompanionDeviceLastSeen: () => undefined,
    upsertCompanionServerKeyPair: () => undefined
  } as unknown as CompanionDeps["storage"];
}

async function waitFor(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (predicate()) {
      return;
    }

    await delay(5);
  }

  throw new Error("Timed out waiting for condition");
}

async function delay(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function sequentialRequests(
  count: number,
  requestFactory: () => Promise<Response>
): Promise<readonly Response[]> {
  const responses: Response[] = [];

  for (let index = 0; index < count; index += 1) {
    responses.push(await requestFactory());
  }

  return responses;
}

async function encryptedRequest(input: {
  readonly baseUrl: string;
  readonly body?: unknown;
  readonly capabilities?: readonly string[];
  readonly logicalMethod: string;
  readonly path: string;
}): Promise<{
  readonly plain: EnvelopeResponsePlain;
  readonly wireStatus: number;
}> {
  requestCounter += 1;
  const requestId = `request-${requestCounter}`;
  const envelope = sealEnvelope({
    devicePublicKey,
    plaintext: {
      ...(input.body === undefined ? {} : { body: input.body }),
      ...(input.capabilities === undefined ? {} : { capabilities: input.capabilities }),
      method: input.logicalMethod,
      path: input.path,
      requestId,
      ts: "2026-07-02T12:00:00.000Z"
    },
    recipientPublicKey: serverPublicKey,
    senderSecretKey: deviceSecretKey
  });
  const response = await fetch(`${input.baseUrl}${input.path}`, {
    body: JSON.stringify(envelope),
    headers: { "content-type": "application/x-difftray-envelope" },
    method: "POST"
  });
  const responseBody = (await response.json()) as EncryptedEnvelope;
  const opened = openEnvelope({
    envelope: responseBody,
    expectedRequestId: requestId,
    recipientSecretKey: deviceSecretKey,
    senderPublicKey: serverPublicKey
  });

  if (!opened.ok) {
    throw new Error(`Failed to open companion response: ${opened.error}`);
  }

  return {
    plain: opened.value as EnvelopeResponsePlain,
    wireStatus: response.status
  };
}

async function rawEncryptedRequest(input: {
  readonly baseUrl: string;
  readonly body?: unknown;
  readonly logicalMethod: string;
  readonly path: string;
}): Promise<{ readonly body: unknown; readonly status: number }> {
  requestCounter += 1;
  const envelope = sealEnvelope({
    devicePublicKey,
    plaintext: {
      ...(input.body === undefined ? {} : { body: input.body }),
      method: input.logicalMethod,
      path: input.path,
      requestId: `request-${requestCounter}`,
      ts: "2026-07-02T12:00:00.000Z"
    },
    recipientPublicKey: serverPublicKey,
    senderSecretKey: deviceSecretKey
  });
  const response = await fetch(`${input.baseUrl}${input.path}`, {
    body: JSON.stringify(envelope),
    headers: { "content-type": "application/x-difftray-envelope" },
    method: "POST"
  });

  return {
    body: (await response.json()) as unknown,
    status: response.status
  };
}

async function boxedPairRequest(input: {
  readonly baseUrl: string;
  readonly body: unknown;
}): Promise<{
  readonly body: unknown;
  readonly wireStatus: number;
}> {
  const envelope = sealEnvelope({
    devicePublicKey,
    plaintext: input.body,
    recipientPublicKey: serverPublicKey,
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
    senderPublicKey: serverPublicKey
  });

  if (!opened.ok) {
    throw new Error(`Failed to open companion pair response: ${opened.error}`);
  }

  return {
    body: opened.value,
    wireStatus: response.status
  };
}

async function boxedPairStatusRequest(input: {
  readonly baseUrl: string;
  readonly pairRequestId: string;
}): Promise<{
  readonly body: unknown;
  readonly wireStatus: number;
}> {
  const response = await fetch(
    `${input.baseUrl}/companion/v1/pair/${input.pairRequestId}`
  );
  const responseBody = (await response.json()) as EncryptedEnvelope;
  const opened = openEnvelope({
    envelope: responseBody,
    recipientSecretKey: deviceSecretKey,
    senderPublicKey: serverPublicKey
  });

  if (!opened.ok) {
    throw new Error(`Failed to open companion pair status response: ${opened.error}`);
  }

  return {
    body: opened.value,
    wireStatus: response.status
  };
}

function openServerEventEnvelope(data: string): unknown {
  const opened = openEnvelope({
    envelope: JSON.parse(data) as EncryptedEnvelope,
    recipientSecretKey: deviceSecretKey,
    senderPublicKey: serverPublicKey
  });

  if (!opened.ok) {
    throw new Error(`Failed to open companion websocket event: ${opened.error}`);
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

async function waitForSocketClose(socket: WebSocket): Promise<number> {
  return await withTimeout(
    new Promise<number>((resolve) => {
      socket.once("close", (code) => {
        resolve(code);
      });
    }),
    "Timed out waiting for websocket close"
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

async function withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timeout = setTimeout(() => {
          reject(new Error(message));
        }, 500);
      })
    ]);
  } finally {
    if (timeout) {
      clearTimeout(timeout);
    }
  }
}

async function rawRequest(
  url: string,
  headers: Record<string, string>
): Promise<{ readonly body: unknown; readonly status: number }> {
  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const clientRequest = request(url, { headers }, (response) => {
      response.on("data", (chunk: Buffer) => {
        chunks.push(chunk);
      });
      response.on("end", () => {
        resolve({
          body: JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown,
          status: response.statusCode ?? 0
        });
      });
    });

    clientRequest.on("error", reject);
    clientRequest.end();
  });
}

describe("reviewed baseline route", () => {
  const path = "/companion/v1/projects/project-1/files/reviewed-baseline";
  const view = { baseChanged: false, reviewedDiffHash: "hash-0", text: "reviewed\n" };
  const body = {
    diffHash: "hash-a",
    expectedReviewTargetId: "target-1",
    path: "src/a.ts"
  };

  function baselineWorkspace(projectId: string) {
    const workspace = testWorkspace(projectId);
    const [file] = workspace.files;
    if (!file) throw new Error("test workspace has no file");
    return {
      ...workspace,
      files: [
        {
          ...file,
          diffHash: "hash-a",
          invalidated: true,
          path: "src/a.ts",
          previousPath: "src/old.ts",
          sinceReviewAvailable: true as const
        },
        { ...file, diffHash: "hash-b", invalidated: true, path: "src/b.ts" }
      ]
    };
  }

  function request(baseUrl: string, requestBody: unknown) {
    return encryptedRequest({ baseUrl, body: requestBody, logicalMethod: "GET", path });
  }

  function expectNotFound(response: Awaited<ReturnType<typeof request>>) {
    expect(response.plain.status).toBe(404);
    expect(response.plain.body).toEqual({
      error: expect.objectContaining({
        code: "not_found",
        message: "Reviewed baseline not found"
      })
    });
  }

  it("answers the saved text of a flagged file the phone shows", async () => {
    const loadReviewedBaseline = vi.fn(async () => view);
    const { baseUrl } = await startServer({
      loadReviewedBaseline,
      loadWorkspaceView: async (projectId) => baselineWorkspace(projectId)
    });

    const response = await request(baseUrl, body);

    expect(response.plain.status).toBe(200);
    expect(response.plain.body).toEqual({ baseline: view });
    expect(loadReviewedBaseline).toHaveBeenCalledExactlyOnceWith(
      "project-1",
      "src/a.ts",
      "src/old.ts",
      "target-1",
      "hash-a"
    );
  });

  it("answers 404 when no text is saved", async () => {
    const { baseUrl } = await startServer({
      loadReviewedBaseline: async () => null,
      loadWorkspaceView: async (projectId) => baselineWorkspace(projectId)
    });

    expectNotFound(await request(baseUrl, body));
  });

  it("answers 404 without a read for another target, hash, file or path", async () => {
    const loadReviewedBaseline = vi.fn(async () => view);
    const { baseUrl } = await startServer({
      loadReviewedBaseline,
      loadWorkspaceView: async (projectId) => baselineWorkspace(projectId)
    });

    for (const requestBody of [
      { ...body, expectedReviewTargetId: "target-0" },
      { ...body, diffHash: "hash-old" },
      { ...body, diffHash: "hash-b", path: "src/b.ts" },
      { ...body, path: "src/missing.ts" },
      { ...body, path: "../secret" }
    ]) {
      expectNotFound(await request(baseUrl, requestBody));
    }
    expect(loadReviewedBaseline).not.toHaveBeenCalled();
  });

  it("answers 400 for an incomplete body", async () => {
    const loadReviewedBaseline = vi.fn(async () => view);
    const { baseUrl } = await startServer({
      loadReviewedBaseline,
      loadWorkspaceView: async (projectId) => baselineWorkspace(projectId)
    });

    const response = await request(baseUrl, {
      expectedReviewTargetId: "target-1",
      path: "src/a.ts"
    });

    expect(response.plain.status).toBe(400);
    expect(response.plain.body).toEqual({
      error: expect.objectContaining({ code: "bad_request" })
    });
    expect(loadReviewedBaseline).not.toHaveBeenCalled();
  });

  it("answers 404 for an unavailable project without any read", async () => {
    const loadReviewedBaseline = vi.fn(async () => view);
    const loadWorkspaceView = vi.fn(async (projectId: string) =>
      baselineWorkspace(projectId)
    );
    const { baseUrl } = await startServer({
      isProjectAvailable: async () => false,
      loadReviewedBaseline,
      loadWorkspaceView
    });

    expectNotFound(await request(baseUrl, body));
    expect(loadWorkspaceView).not.toHaveBeenCalled();
    expect(loadReviewedBaseline).not.toHaveBeenCalled();
  });

  it("answers 404 when the project vanishes during the workspace load", async () => {
    let available = true;
    const { baseUrl } = await startServer({
      isProjectAvailable: async () => available,
      loadReviewedBaseline: async () => view,
      loadWorkspaceView: async () => {
        available = false;
        throw new Error("gone");
      }
    });

    expectNotFound(await request(baseUrl, body));
  });

  it("answers 404 when the project vanishes during the baseline read", async () => {
    let available = true;
    const failing = await startServer({
      isProjectAvailable: async () => available,
      loadReviewedBaseline: async () => {
        available = false;
        throw new Error("gone");
      },
      loadWorkspaceView: async (projectId) => baselineWorkspace(projectId)
    });
    expectNotFound(await request(failing.baseUrl, body));

    available = true;
    const answering = await startServer({
      isProjectAvailable: async () => available,
      loadReviewedBaseline: async () => {
        available = false;
        return view;
      },
      loadWorkspaceView: async (projectId) => baselineWorkspace(projectId)
    });
    expectNotFound(await request(answering.baseUrl, body));
  });

  it("keeps a read failure internal while the project is available", async () => {
    const { baseUrl } = await startServer({
      loadReviewedBaseline: async () => {
        throw new Error("sqlite failed");
      },
      loadWorkspaceView: async (projectId) => baselineWorkspace(projectId)
    });

    const response = await request(baseUrl, body);

    expect(response.wireStatus).toBe(500);
    expect(response.plain.body).toMatchObject({
      error: { code: "internal", protocolVersion: COMPANION_PROTOCOL_VERSION }
    });
  });
});
