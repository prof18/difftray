import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import {
  COMPANION_CAPABILITY_PROJECT_IDENTITY,
  COMPANION_PROTOCOL_VERSION,
  encodeBase64Url,
  openEnvelope,
  sealEnvelope,
  sealRequestV2,
  type EncodedKeyPair,
  type EncryptedEnvelope,
  type EncryptionPurpose,
  type FrameChannelV2,
  type RequestV2
} from "@difftray/companion-protocol";
import { openStorage, type DifftrayStorage } from "@difftray/storage";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

import type { CompanionDeps } from "./api.js";
import {
  createCompanionAuthManager,
  createCompanionEnvelopeVerifier,
  getOrCreateCompanionServerIdentity,
  type CompanionAuthManager
} from "./auth.js";
import { nodeNoiseCrypto } from "./node-noise-crypto.js";
import { createCompanionServer, type CompanionServer } from "./server.js";

const clockText = "Check that the clocks on your phone and computer are correct";
const project = {
  id: "project-1",
  name: "Project",
  path: "/tmp/project",
  repositoryName: "repository"
};

type PhoneRequest = {
  readonly body?: unknown;
  readonly capabilities?: readonly string[];
  readonly method?: string;
  readonly path: string;
  readonly purpose?: EncryptionPurpose;
  readonly sentAt?: Date;
  /** The path of the URL, when it differs from the encrypted one. */
  readonly url?: string;
};

describe("companion server with encryption version 2", () => {
  let auth: CompanionAuthManager;
  let baseUrl: string;
  let closedProjects: string[];
  let directory: string;
  let isIdentityBroken: boolean;
  let phone: EncodedKeyPair;
  let server: CompanionServer;
  let serverPublicKey: string;
  let sockets: WebSocket[];
  let storage: DifftrayStorage;

  beforeEach(async () => {
    directory = mkdtempSync(path.join(tmpdir(), "difftray-server-v2-"));
    storage = openStorage(path.join(directory, "difftray.sqlite"));
    closedProjects = [];
    isIdentityBroken = false;
    sockets = [];
    phone = createKeys();
    await startServer();
  });

  async function startServer(): Promise<void> {
    auth = createCompanionAuthManager({ storage });
    const identity = getOrCreateCompanionServerIdentity({
      appVersion: "1.2.3",
      serverName: "Test Mac",
      storage
    });
    serverPublicKey = identity.serverPublicKey;
    server = createCompanionServer({
      closeProject: async (projectId: string) => {
        closedProjects.push(projectId);
        return true;
      },
      companionAuth: auth,
      companionEnvelope: createCompanionEnvelopeVerifier({ storage }),
      isProjectAvailable: async () => true,
      listRecentProjects: async () => [project],
      listServerAddresses: () => {
        throw new Error("/Users/somebody/secret");
      },
      loadFileDiff: async (_projectId: string, filePath: string) => ({
        content: { newText: "x".repeat(200_000), oldText: filePath },
        contentKind: "text",
        diffHash: "hash"
      }),
      loadWorkspaceView: async () => ({ files: [{ path: "a.txt" }, { path: "b.txt" }] }),
      revokeDevice: (deviceId: string) => {
        storage.revokeCompanionDevice(deviceId);
        server.revokeDevice(deviceId);
      },
      serverIdentity: () => {
        if (isIdentityBroken) {
          throw new Error("database is locked");
        }
        return identity;
      },
      storage
    } as unknown as CompanionDeps);
    baseUrl = `http://127.0.0.1:${(await server.start(0)).port}`;
  }

  /** The start of the app again: only the storage survives. */
  async function restartServer(): Promise<void> {
    await server.stop();
    await startServer();
  }

  afterEach(async () => {
    for (const socket of sockets) {
      socket.terminate();
    }
    await server.stop();
    storage.close();
    rmSync(directory, { force: true, recursive: true });
  });

  it("answers the version 2 handshake with the fields of version 1", async () => {
    const first = await fetch(`${baseUrl}/companion/v1/handshake`);
    const second = await fetch(`${baseUrl}/companion/v2/handshake`);

    expect(second.status).toBe(200);
    expect(await second.json()).toEqual(await first.json());

    const statuses: number[] = [];
    for (let count = 1; count < 121; count += 1) {
      statuses.push((await fetch(`${baseUrl}/companion/v2/handshake`)).status);
    }
    expect(statuses.slice(0, 119).every((status) => status === 200)).toBe(true);
    expect(statuses[119]).toBe(429);
  });

  it("pairs with a QR secret and keeps the phone paired when the request repeats", async () => {
    const { secret } = auth.startPairing();
    const answers = await Promise.all([
      pairRequest(phone, { secret }),
      pairRequest(phone, { secret })
    ]);

    expect(answers.map((answer) => answer.plain)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          body: expect.objectContaining({ serverName: "Test Mac", status: "approved" }),
          status: 200
        }),
        expect.objectContaining({
          body: errorBody("pairing_expired", "Pairing has expired"),
          status: 401
        })
      ])
    );
    expect((await send(phone, projectList)).plain?.status).toBe(200);
  });

  it("refuses a pair request for another key than its sender's", async () => {
    const { secret } = auth.startPairing();
    const answer = await pairRequest(phone, {
      devicePublicKey: createKeys().publicKey,
      secret
    });

    expect(answer.plain?.status).toBe(400);
    expect(storage.listCompanionDevices()).toEqual([]);
  });

  it("answers the pair status only for the phone that started the pairing", async () => {
    const { code } = auth.startPairing();
    const pending = await pairRequest(phone, { code });
    const { pairRequestId } = pending.plain?.body as { readonly pairRequestId: string };
    const status = pairStatus(pairRequestId);
    const notFound = {
      body: errorBody("not_found", "Pair request not found"),
      status: 404
    };

    expect(pending.plain?.status).toBe(202);
    expect((await send(phone, status)).plain?.body).toEqual({ status: "pending" });
    expect((await send(createKeys(), status)).plain).toMatchObject(notFound);

    auth.approvePairRequest(pairRequestId);
    expect((await send(createKeys(), status)).plain).toMatchObject(notFound);
    expect((await send(phone, status)).plain?.body).toMatchObject({ status: "approved" });
    expect((await send(phone, projectList)).plain?.status).toBe(200);
  });

  it("encrypts the answer to a denied pairing", async () => {
    const { code } = auth.startPairing();
    const pending = await pairRequest(phone, { code });
    const { pairRequestId } = pending.plain?.body as { readonly pairRequestId: string };
    auth.denyPairRequest(pairRequestId);

    expect(await send(phone, pairStatus(pairRequestId))).toMatchObject({
      plain: { body: errorBody("forbidden", "Pair request was denied"), status: 403 },
      wireStatus: 403
    });
    expect((await send(createKeys(), pairStatus(pairRequestId))).plain?.status).toBe(404);
  });

  it("keeps the version 1 answer for a POST to the pair status", async () => {
    for (const body of [{}, sealV1(phone, {})]) {
      const response = await post("/companion/v1/pair/some-id", body);

      expect(response.status).toBe(404);
      expect(await response.json()).toEqual(errorBody("not_found", "Route not found"));
    }
  });

  it("answers a request with more than 65,535 bytes and ignores the URL query", async () => {
    pairPhone(phone);
    const diff = "/companion/v1/projects/project-1/files/diff";
    const answer = await send(phone, {
      body: { path: "a.txt" },
      path: diff,
      url: `${diff}?path=b.txt`
    });

    expect(answer.plain?.body).toMatchObject({
      content: { newText: "x".repeat(200_000), oldText: "a.txt" }
    });
  });

  it("finds the route by the encrypted method", async () => {
    pairPhone(phone);
    const answer = await send(phone, {
      method: "DELETE",
      path: "/companion/v1/projects/project-1"
    });

    expect(answer.plain?.status).toBe(200);
    expect(closedProjects).toEqual(["project-1"]);
  });

  it("passes the capabilities of the request", async () => {
    pairPhone(phone);
    const capabilities = [COMPANION_CAPABILITY_PROJECT_IDENTITY];

    expect(JSON.stringify((await send(phone, projectList)).plain)).not.toContain(
      "repositoryName"
    );
    expect(
      JSON.stringify((await send(phone, { ...projectList, capabilities })).plain)
    ).toContain("repositoryName");
  });

  it("runs a repeated request only once", async () => {
    pairPhone(phone);
    const url = "/companion/v1/projects/project-1";
    const [first, copy] = sealTwice(
      "request",
      plaintextOf({ method: "DELETE", path: url })
    );

    expect((await deliver({ ...first, url })).plain?.status).toBe(200);
    expect((await deliver({ ...copy, url })).plain).toMatchObject({
      body: errorBody("unauthorized", "Unauthorized"),
      status: 401
    });
    expect(closedProjects).toEqual(["project-1"]);
  });

  it("takes no more messages once it stops, also while a phone does not disconnect", async () => {
    pairPhone(phone);
    const { socket } = await connect(phone);
    socket.pause();
    const stopping = server.stop();

    const request = { method: "DELETE", path: "/companion/v1/projects/project-1" };
    expect((await send(phone, request)).wireStatus).toBe(401);
    expect(closedProjects).toEqual([]);

    socket.terminate();
    await stopping;
    await startServer();
  });

  describe("after a restart, with a phone whose clock is ahead", () => {
    const ahead = () => new Date(Date.now() + 3 * 60_000);

    it("refuses a repeated request and takes a later one", async () => {
      pairPhone(phone);
      const url = "/companion/v1/projects/project-1";
      const [first, copy] = sealTwice(
        "request",
        plaintextOf({ method: "DELETE", path: url, sentAt: ahead() })
      );
      expect((await deliver({ ...first, url })).plain?.status).toBe(200);
      await restartServer();

      expect((await deliver({ ...copy, url })).plain).toMatchObject({
        body: errorBody("unauthorized", clockText),
        status: 401
      });
      expect(closedProjects).toEqual(["project-1"]);
      const later = await send(phone, { ...projectList, sentAt: ahead() });
      expect(later.plain?.status).toBe(200);
    });

    it("refuses a repeated first frame", async () => {
      pairPhone(phone);
      const body = { kind: "auth", ts: ahead().toISOString() };
      const [first, copy] = sealTwice("events", body);
      const original = await openSocket();
      original.socket.send(JSON.stringify(first.request));
      expect(first.openResponse(await original.next())?.value).toMatchObject({
        kind: "hello"
      });
      await restartServer();
      const { closed, next, socket } = await openSocket();
      socket.send(JSON.stringify(copy.request));

      expect(copy.openResponse(await next())?.value).toEqual(
        errorBody("unauthorized", clockText)
      );
      expect(await closed).toBe(1008);
    });

    it("pairs nobody with a repeated pair request", async () => {
      for (const kind of ["secret", "code"] as const) {
        const url = "/companion/v1/pair";
        const [first, copy] = sealTwice(
          "pair",
          plaintextOf({
            body: pairBody(phone, { [kind]: auth.startPairing()[kind] }),
            method: "POST",
            path: url,
            sentAt: ahead()
          })
        );
        expect((await deliver({ ...first, url })).plain?.status).toBe(
          kind === "secret" ? 200 : 202
        );
        storage.revokeCompanionDevice(phone.publicKey);
        await restartServer();
        // Even while the user pairs another phone.
        auth.startPairing();

        expect((await deliver({ ...copy, url })).plain?.status).toBe(401);
        expect(
          storage.listCompanionDevices().filter((device) => !device.revokedAt)
        ).toEqual([]);
      }
    });
  });

  it.each<[string, PhoneRequest, number, string, string]>([
    [
      "a wrong clock",
      { path: "/companion/v1/projects", sentAt: new Date(Date.now() + 6 * 60_000) },
      401,
      "unauthorized",
      clockText
    ],
    [
      "an unknown route",
      { path: "/companion/v1/nothing" },
      404,
      "not_found",
      "Route not found"
    ],
    [
      "a wrong method",
      { method: "PUT", path: "/companion/v1/projects" },
      404,
      "not_found",
      "Route not found"
    ],
    [
      "another path than the URL",
      { path: "/companion/v1/repositories", url: "/companion/v1/projects" },
      401,
      "unauthorized",
      "Unauthorized"
    ],
    [
      "a failing handler",
      { path: "/companion/v1/server/addresses" },
      500,
      "internal",
      "Internal server error"
    ]
  ])("encrypts the answer to %s", async (_name, request, status, code, message) => {
    pairPhone(phone);

    expect(await send(phone, request)).toMatchObject({
      plain: { body: errorBody(code, message), status },
      wireStatus: status
    });
  });

  it("encrypts the answer to a request without a request id", async () => {
    pairPhone(phone);
    const sealed = sealPlaintext(phone, "request", {
      method: "GET",
      path: "/companion/v1/projects",
      ts: new Date().toISOString()
    });

    expect((await deliver({ ...sealed, url: "/companion/v1/projects" })).plain).toEqual({
      body: errorBody("bad_request", "Invalid request"),
      requestId: "",
      status: 400,
      ts: expect.any(String)
    });
  });

  it("encrypts the answer to a revoked phone", async () => {
    pairPhone(phone);
    storage.revokeCompanionDevice(phone.publicKey);

    expect((await send(phone, projectList)).plain).toMatchObject({
      body: errorBody("forbidden", "Device was revoked"),
      status: 403
    });
  });

  it("encrypts the answer when the storage fails", async () => {
    pairPhone(phone);
    breakLastSeen();

    expect((await send(phone, projectList)).plain).toMatchObject({
      body: errorBody("internal", "Internal server error"),
      status: 500
    });
  });

  it("gives one plain answer to every message that it cannot open", async () => {
    pairPhone(phone);
    const changed = seal(phone, projectList);
    const answers = [
      await send(createKeys(), projectList),
      await deliver({ ...changed, request: withChangedByte(changed.request) }),
      await send(phone, { ...projectList, purpose: "pair" }),
      // Not a pairing path, so an unknown key gets no further here either.
      await send(createKeys(), { path: "/companion/v1/pair/a/b", purpose: "pair" })
    ];

    for (const answer of answers) {
      expect(answer).toEqual({
        plain: null,
        raw: errorBody("unauthorized", "Unauthorized"),
        wireStatus: 401
      });
    }
  });

  it("counts the pair status requests of all ids together", async () => {
    const statuses: number[] = [];

    for (let index = 0; index < 41; index += 1) {
      statuses.push((await send(phone, pairStatus(`id-${index}`))).wireStatus);
    }

    expect(statuses.slice(0, 40).every((status) => status === 404)).toBe(true);
    expect(statuses[40]).toBe(429);
  });

  it("serves both versions at the same time", async () => {
    const oldPhone = createKeys();
    pairPhone(oldPhone);
    pairPhone(phone);
    const oldSocket = await openSocket();
    oldSocket.socket.send(
      JSON.stringify(sealV1(oldPhone, { kind: "auth", ts: new Date().toISOString() }))
    );
    expect(openV1(oldPhone, await oldSocket.next())).toMatchObject({ kind: "hello" });
    await oldSocket.next();
    const { channel, next } = await connect(phone);
    channel.open(await next());

    const [oldAnswer, newAnswer] = await Promise.all([
      post(projectList.path, sealV1(oldPhone, plaintextOf(projectList))),
      send(phone, projectList)
    ]);
    expect(openV1(oldPhone, await oldAnswer.text())).toMatchObject({ status: 200 });
    expect(newAnswer.plain?.status).toBe(200);

    server.broadcast({ kind: "server_stopping" });
    expect(openV1(oldPhone, await oldSocket.next())).toEqual({ kind: "server_stopping" });
    expect(channel.open(await next())?.value).toEqual({ kind: "server_stopping" });
  });

  describe("live events", () => {
    beforeEach(() => pairPhone(phone));

    it("sends hello as message 2 and three frames in each direction", async () => {
      const { channel, hello, next, socket } = await connect(phone);
      expect(hello).toEqual({
        kind: "hello",
        protocolVersion: COMPANION_PROTOCOL_VERSION,
        serverName: "Test Mac"
      });
      expect(channel.open(await next())?.value).toMatchObject({
        kind: "workspace_changed"
      });

      for (let count = 0; count < 3; count += 1) {
        const before = lastSeenAt();
        await vi.waitFor(() => expect(Date.now()).toBeGreaterThan(before));
        socket.send(JSON.stringify(channel.seal({ kind: "ping" })));
        expect(channel.open(await next())?.value).toEqual({ kind: "pong" });
        expect(lastSeenAt()).toBeGreaterThan(before);
      }
    });

    it.each(["repeated", "skipped", "version 1"])(
      "closes the socket at a %s frame",
      async (wrong) => {
        const { channel, closed, next, socket } = await connect(phone);
        channel.open(await next());
        const frame = channel.seal({ kind: "ping" });
        const later = channel.seal({ kind: "ping" });
        if (wrong !== "skipped") {
          socket.send(JSON.stringify(frame));
          expect(channel.open(await next())?.value).toEqual({ kind: "pong" });
        }

        socket.send(
          JSON.stringify(
            wrong === "repeated"
              ? frame
              : wrong === "skipped"
                ? later
                : sealV1(phone, { kind: "ping" })
          )
        );

        expect(await closed).toBe(1008);
      }
    );

    it("answers a repeated first frame with an encrypted error", async () => {
      const [first, copy] = sealTwice("events", authBody());
      const original = await openSocket();
      original.socket.send(JSON.stringify(first.request));
      expect(first.openResponse(await original.next())?.value).toMatchObject({
        kind: "hello"
      });
      const { closed, next, socket } = await openSocket();
      socket.send(JSON.stringify(copy.request));

      expect(copy.openResponse(await next())?.value).toEqual(
        errorBody("unauthorized", "Unauthorized")
      );
      expect(await closed).toBe(1008);
    });

    it.each([
      ["a wrong clock", { ts: "2020-01-01T00:00:00.000Z" }, "unauthorized"],
      ["another first body", { kind: "ping" }, "bad_request"]
    ])("answers %s with an encrypted error", async (_name, change, code) => {
      const { answer, closed } = await refusedSocket({ ...authBody(), ...change });

      expect(answer).toMatchObject({ error: { code } });
      expect(await closed).toBe(1008);
    });

    it("answers a storage failure with an encrypted error", async () => {
      breakLastSeen();
      const { answer, closed } = await refusedSocket(authBody());

      expect(answer).toEqual(errorBody("internal", "Internal server error"));
      expect(await closed).toBe(1008);
    });

    it("closes the socket and still stops when the storage fails at any other point", async () => {
      const { channel, closed, next, socket } = await connect(phone);
      channel.open(await next());
      const findDevice = storage.findCompanionDeviceByPublicKey;
      Object.assign(storage, {
        findCompanionDeviceByPublicKey: () => {
          throw new Error("database is locked");
        }
      });
      socket.send(JSON.stringify(channel.seal({ kind: "ping" })));
      expect(await closed).toBe(1011);

      const first = await openSocket();
      first.socket.send(
        JSON.stringify(sealPlaintext(phone, "events", authBody()).request)
      );
      expect(await first.closed).toBe(1011);

      Object.assign(storage, { findCompanionDeviceByPublicKey: findDevice });
      isIdentityBroken = true;
      const second = await openSocket();
      second.socket.send(
        JSON.stringify(sealPlaintext(phone, "events", authBody()).request)
      );
      expect(await second.closed).toBe(1011);

      isIdentityBroken = false;
      await restartServer();
    });

    it("tells a revoked phone that it is revoked", async () => {
      storage.revokeCompanionDevice(phone.publicKey);
      const { answer, closed } = await refusedSocket(authBody());

      expect(answer).toEqual({ kind: "device_revoked" });
      expect(await closed).toBe(1008);
    });

    it("tells a connected phone that it gets revoked", async () => {
      const { channel, closed, next } = await connect(phone);
      channel.open(await next());
      server.revokeDevice(phone.publicKey);

      expect(channel.open(await next())?.value).toEqual({ kind: "device_revoked" });
      expect(await closed).toBe(1008);
    });

    it("refuses a frame above the size limit of a request and keeps running", async () => {
      const { closed, socket } = await openSocket();
      socket.send(JSON.stringify({ devicePk: "A".repeat(300_000), m: "AA", v: 2 }));

      expect(await closed).toBe(1009);
      expect((await connect(phone)).hello).toMatchObject({ kind: "hello" });
    });

    it("takes no more frames of a phone that the storage lists as revoked", async () => {
      const { channel, closed, next, socket } = await connect(phone);
      channel.open(await next());
      storage.revokeCompanionDevice(phone.publicKey);
      socket.send(JSON.stringify(channel.seal({ kind: "ping" })));

      expect(await closed).toBe(1008);
    });

    it("closes without an answer when the first frame does not open", async () => {
      const requests = [
        sealPlaintext(phone, "request", authBody()).request,
        withChangedByte(sealPlaintext(phone, "events", authBody()).request),
        sealPlaintext(createKeys(), "events", authBody()).request
      ];

      for (const request of requests) {
        const { closed, received, socket } = await openSocket();
        socket.send(JSON.stringify(request));

        expect(await closed).toBe(1008);
        expect(received).toEqual([]);
      }
    });
  });

  const projectList: PhoneRequest = { path: "/companion/v1/projects" };

  function pairStatus(id: string): PhoneRequest {
    return { path: `/companion/v1/pair/${id}`, purpose: "pair" };
  }

  function pairPhone(keys: EncodedKeyPair): void {
    storage.upsertCompanionDevice({
      id: keys.publicKey,
      name: "Phone",
      platform: "ios",
      publicKey: keys.publicKey
    });
  }

  function lastSeenAt(): number {
    const device = storage.findCompanionDeviceByPublicKey(phone.publicKey);

    return Date.parse(device?.lastSeenAt ?? "");
  }

  function breakLastSeen(): void {
    Object.assign(storage, {
      touchCompanionDeviceLastSeen: () => {
        throw new Error("database is locked");
      }
    });
  }

  function pairBody(keys: EncodedKeyPair, body: Record<string, unknown>) {
    return {
      deviceId: keys.publicKey,
      deviceName: "Phone",
      devicePublicKey: keys.publicKey,
      platform: "ios",
      protocolVersion: COMPANION_PROTOCOL_VERSION,
      ...body
    };
  }

  function pairRequest(keys: EncodedKeyPair, body: Record<string, unknown>) {
    return send(keys, {
      body: pairBody(keys, body),
      method: "POST",
      path: "/companion/v1/pair",
      purpose: "pair"
    });
  }

  /** The same message 1 twice, each with its own state to open an answer. */
  function sealTwice(purpose: EncryptionPurpose, plaintext: unknown) {
    const ephemeral = nodeNoiseCrypto.generateKeyPair();
    const crypto = { ...nodeNoiseCrypto, generateKeyPair: () => ephemeral };
    const pair = [
      sealPlaintext(phone, purpose, plaintext, crypto),
      sealPlaintext(phone, purpose, plaintext, crypto)
    ] as const;
    expect(pair[0].request).toEqual(pair[1].request);

    return pair;
  }

  function sealPlaintext(
    keys: EncodedKeyPair,
    purpose: EncryptionPurpose,
    plaintext: unknown,
    crypto = nodeNoiseCrypto
  ) {
    return sealRequestV2({
      crypto,
      deviceKeyPair: keys,
      plaintext,
      purpose,
      serverPublicKey
    });
  }

  function seal(keys: EncodedKeyPair, request: PhoneRequest) {
    return {
      ...sealPlaintext(keys, request.purpose ?? "request", plaintextOf(request)),
      url: request.url ?? request.path
    };
  }

  function send(keys: EncodedKeyPair, request: PhoneRequest) {
    return deliver(seal(keys, request));
  }

  async function deliver(sealed: ReturnType<typeof seal>) {
    const response = await post(sealed.url, sealed.request);
    const raw = (await response.json()) as unknown;
    const opened = sealed.openResponse(raw);

    return {
      plain: (opened?.value ?? null) as {
        readonly body: unknown;
        readonly status: number;
      } | null,
      raw,
      wireStatus: response.status
    };
  }

  function post(url: string, body: unknown): Promise<Response> {
    return fetch(`${baseUrl}${url}`, { body: JSON.stringify(body), method: "POST" });
  }

  function sealV1(keys: EncodedKeyPair, plaintext: unknown): EncryptedEnvelope {
    return sealEnvelope({
      devicePublicKey: keys.publicKey,
      plaintext,
      recipientPublicKey: serverPublicKey,
      senderSecretKey: keys.secretKey
    });
  }

  function openV1(keys: EncodedKeyPair, envelope: unknown): unknown {
    const opened = openEnvelope({
      envelope: (typeof envelope === "string"
        ? JSON.parse(envelope)
        : envelope) as EncryptedEnvelope,
      recipientSecretKey: keys.secretKey,
      senderPublicKey: serverPublicKey
    });

    return opened.ok ? opened.value : opened.error;
  }

  async function openSocket() {
    const socket = new WebSocket(`${baseUrl.replace("http", "ws")}/companion/v1/events`);
    sockets.push(socket);
    const received: unknown[] = [];
    const waiting: ((frame: unknown) => void)[] = [];
    socket.on("message", (data) => {
      const frame = JSON.parse((data as Buffer).toString("utf8")) as unknown;
      const waiter = waiting.shift();
      if (waiter) {
        waiter(frame);
      } else {
        received.push(frame);
      }
    });
    const closed = new Promise<number>((resolve) => socket.once("close", resolve));
    await new Promise((resolve, reject) => {
      socket.once("open", resolve);
      socket.once("error", reject);
    });

    return {
      closed,
      next: () =>
        received.length > 0
          ? Promise.resolve(received.shift())
          : new Promise<unknown>((resolve) => waiting.push(resolve)),
      received,
      socket
    };
  }

  async function connect(keys: EncodedKeyPair) {
    const sealed = sealPlaintext(keys, "events", authBody());
    const connection = await openSocket();
    connection.socket.send(JSON.stringify(sealed.request));
    const opened = sealed.openResponse(await connection.next());

    return {
      ...connection,
      channel: opened?.channel as FrameChannelV2,
      hello: opened?.value
    };
  }

  async function refusedSocket(plaintext: unknown) {
    const sealed = sealPlaintext(phone, "events", plaintext);
    const { closed, next, socket } = await openSocket();
    socket.send(JSON.stringify(sealed.request));

    return { answer: sealed.openResponse(await next())?.value, closed };
  }
});

function plaintextOf(request: PhoneRequest) {
  return {
    ...(request.body === undefined ? {} : { body: request.body }),
    ...(request.capabilities ? { capabilities: request.capabilities } : {}),
    method: request.method ?? "GET",
    path: request.path,
    requestId: "request-1",
    ts: (request.sentAt ?? new Date()).toISOString()
  };
}

function authBody() {
  return { kind: "auth", ts: new Date().toISOString() };
}

function errorBody(code: string, message: string) {
  return { error: { code, message, protocolVersion: COMPANION_PROTOCOL_VERSION } };
}

function withChangedByte(request: RequestV2): RequestV2 {
  const middle = request.m.length / 2;
  const changed = request.m.charAt(middle) === "A" ? "B" : "A";

  return {
    ...request,
    m: `${request.m.slice(0, middle)}${changed}${request.m.slice(middle + 1)}`
  };
}

function createKeys(): EncodedKeyPair {
  const keys = nodeNoiseCrypto.generateKeyPair();

  return {
    publicKey: encodeBase64Url(keys.publicKey),
    secretKey: encodeBase64Url(keys.secretKey)
  };
}
