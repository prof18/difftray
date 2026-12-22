import { createServer, type Server as HttpServer } from "node:http";

import {
  COMPANION_PROTOCOL_VERSION,
  isRequestV2,
  type CompanionErrorBody,
  type CompanionServerEvent,
  type EncryptedEnvelope,
  type FrameChannelV2,
  type RequestV2
} from "@difftray/companion-protocol";
import { WebSocket, WebSocketServer, type RawData } from "ws";

import {
  companionError,
  createCompanionApi,
  createPairingRoutesV2,
  type CompanionDeps
} from "./api.js";
import {
  createCompanionEncryptionV2,
  refusalResponse,
  type CompanionEncryptionV2
} from "./encryption-v2.js";
import { companionBodyLimitBytes, createCompanionRouter } from "./router.js";

export type CompanionServer = {
  readonly broadcast: (event: CompanionServerEvent) => void;
  readonly revokeDevice: (deviceId: string) => void;
  readonly start: (preferredPort: number) => Promise<{ readonly port: number }>;
  readonly stop: () => Promise<void>;
};

type SocketMessage = CompanionServerEvent | { readonly kind: "pong" };

type ConnectedSocket = {
  readonly deviceId: string;
  lastSeenAt: number;
  /** Null when the frame does not come from the paired device. */
  readonly open: (frame: unknown) => { readonly body: unknown } | null;
  readonly send: (body: SocketMessage) => void;
  readonly socket: WebSocket;
};

const WS_IDLE_TIMEOUT_MS = 90_000;
const defaultIdleSweepIntervalMs = 30_000;
const webSocketAuthTimeoutMs = 5_000;
const noCurrentProjectId = "__difftray_no_current_project__";

export function createCompanionServer(
  deps: CompanionDeps,
  options: {
    readonly idleTimeoutMs?: number;
    readonly idleSweepIntervalMs?: number;
  } = {}
): CompanionServer {
  const encryptionV2 = createCompanionEncryptionV2({ storage: deps.storage });
  const router = createCompanionRouter(createCompanionApi(deps), deps.companionEnvelope, {
    encryption: encryptionV2,
    pairingRoutes: createPairingRoutesV2(deps)
  });
  const httpServer = createServer((request, response) => {
    void router(request, response);
  });
  const webSocketServer = new WebSocketServer({
    maxPayload: companionBodyLimitBytes,
    noServer: true
  });
  const sockets = new Set<ConnectedSocket>();
  const idleTimeoutMs = options.idleTimeoutMs ?? WS_IDLE_TIMEOUT_MS;
  const idleSweepIntervalMs = options.idleSweepIntervalMs ?? defaultIdleSweepIntervalMs;
  let idleSweepTimer: ReturnType<typeof setInterval> | undefined;

  httpServer.on("upgrade", (request, socket, head) => {
    if (request.url !== "/companion/v1/events") {
      socket.destroy();
      return;
    }

    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      let connected: ConnectedSocket | undefined;
      // The library closes the socket after an invalid or too large frame. Without a
      // listener, its error would end the app.
      webSocket.on("error", () => undefined);
      const authTimeout = setTimeout(() => {
        closeUnauthorized(webSocket);
      }, webSocketAuthTimeoutMs);

      webSocket.once("close", () => {
        clearTimeout(authTimeout);

        if (connected) {
          sockets.delete(connected);
        }
      });
      webSocket.once("message", (data) => {
        const frame = parseFrame(data);

        try {
          const accepted = isRequestV2(frame)
            ? acceptSocketV2(encryptionV2, webSocket, frame)
            : acceptSocketV1(deps, webSocket, frame);

          if (!accepted) {
            closeUnauthorized(webSocket);
            return;
          }

          clearTimeout(authTimeout);
          connected = accepted;
          sockets.add(connected);
          connected.send({
            kind: "hello",
            protocolVersion: COMPANION_PROTOCOL_VERSION,
            serverName: deps.serverIdentity().serverName
          });
        } catch {
          closeFailed(webSocket);
          return;
        }

        void replayProjectListInvalidation(deps, connected);
        webSocket.on("message", (message) => {
          if (connected) {
            handleAuthenticatedWebSocketMessage(connected, message);
          }
        });
      });
    });
  });

  return {
    broadcast: (event) => {
      for (const connected of sockets) {
        connected.send(event);
      }
    },
    revokeDevice: (deviceId) => {
      for (const connected of sockets) {
        if (connected.deviceId !== deviceId) {
          continue;
        }

        connected.send({ kind: "device_revoked" });
        sockets.delete(connected);
        connected.socket.close(1008, "Device revoked");
      }
    },
    start: (preferredPort) =>
      new Promise((resolve, reject) => {
        const onError = (error: Error): void => {
          httpServer.off("listening", onListening);
          reject(error);
        };
        const onListening = (): void => {
          httpServer.off("error", onError);
          const address = httpServer.address();

          if (!address || typeof address === "string") {
            reject(new Error("Companion server did not bind to a TCP port"));
            return;
          }

          idleSweepTimer = setInterval(() => {
            const now = Date.now();

            for (const connected of sockets) {
              if (now - connected.lastSeenAt <= idleTimeoutMs) {
                continue;
              }

              sockets.delete(connected);
              connected.socket.terminate();
            }
          }, idleSweepIntervalMs);
          idleSweepTimer.unref();
          resolve({ port: address.port });
        };

        httpServer.once("error", onError);
        httpServer.once("listening", onListening);
        httpServer.listen(preferredPort, preferredPort === 0 ? "127.0.0.1" : "0.0.0.0");
      }),
    stop: async () => {
      encryptionV2.stop();

      if (idleSweepTimer) {
        clearInterval(idleSweepTimer);
        idleSweepTimer = undefined;
      }

      for (const { socket } of sockets) {
        socket.close();
      }
      sockets.clear();

      await closeWebSocketServer(webSocketServer);
      await closeHttpServer(httpServer);
    }
  };
}

/** Returns null when the first frame is refused; the caller closes the socket. */
function acceptSocketV1(
  deps: CompanionDeps,
  socket: WebSocket,
  frame: unknown
): ConnectedSocket | null {
  const envelope = readWebSocketEnvelope(frame);

  if (!envelope.ok) {
    return null;
  }

  const verified = deps.companionEnvelope.verifyWebSocketAuthEnvelope(envelope.value);

  if (!verified.ok) {
    if (verified.reason === "revoked") {
      sendWebSocketBody(deps, socket, verified.device.devicePublicKey, {
        kind: "device_revoked"
      });
    }

    return null;
  }

  const { deviceId, devicePublicKey } = verified.device;

  return {
    deviceId,
    lastSeenAt: Date.now(),
    open: (nextFrame) => {
      const nextEnvelope = readWebSocketEnvelope(nextFrame);

      if (!nextEnvelope.ok) {
        return null;
      }

      const opened = deps.companionEnvelope.openWebSocketClientEnvelope({
        devicePublicKey,
        envelope: nextEnvelope.value
      });

      return opened.ok ? opened : null;
    },
    send: (body) => sendWebSocketBody(deps, socket, devicePublicKey, body),
    socket
  };
}

/** Returns null when the first frame is refused; the caller closes the socket. */
function acceptSocketV2(
  encryption: CompanionEncryptionV2,
  socket: WebSocket,
  frame: RequestV2
): ConnectedSocket | null {
  const exchange = encryption.open(frame, "events");

  if (!exchange?.device) {
    return null;
  }

  const { device, plaintext, refusal } = exchange;
  let channel: FrameChannelV2 | undefined;

  // The first body is the answer to the first frame, whatever it says.
  const send = (body: CompanionErrorBody | SocketMessage): void => {
    if (socket.readyState !== WebSocket.OPEN) {
      return;
    }

    if (channel) {
      socket.send(JSON.stringify(channel.seal(body)));
      return;
    }

    const answer = exchange.respond(body);
    channel = answer.channel;
    socket.send(JSON.stringify(answer.response));
  };

  if (refusal === "revoked") {
    send({ kind: "device_revoked" });
    return null;
  }

  if (refusal || plaintext.kind !== "auth") {
    send(refusalResponse(refusal ?? "invalid").body);
    return null;
  }

  try {
    encryption.accept(exchange);
  } catch {
    send(companionError("internal", "Internal server error"));
    return null;
  }

  return {
    deviceId: device.deviceId,
    lastSeenAt: Date.now(),
    open: (nextFrame) => {
      const opened = channel?.open(nextFrame);

      if (!opened || !encryption.isActiveDevice(device.devicePublicKey)) {
        return null;
      }

      encryption.markSeen(device);

      return { body: opened.value };
    },
    send,
    socket
  };
}

async function replayProjectListInvalidation(
  deps: CompanionDeps,
  connected: ConnectedSocket
): Promise<void> {
  try {
    const firstProject = (
      await deps.listRecentProjects({
        includeCommitSubject: false,
        summaryMode: "background"
      })
    )[0];

    // Protocol-v1 mobile releases invalidate the complete project list for any
    // workspace change. Replaying one event after hello closes the race where a
    // background summary finished before an older client authenticated.
    connected.send({
      kind: "workspace_changed",
      projectId: firstProject?.id ?? noCurrentProjectId,
      reason: "filesystem"
    });
  } catch {
    // The compatibility refresh is best effort; hello and the live socket remain valid.
  }
}

function handleAuthenticatedWebSocketMessage(
  connected: ConnectedSocket,
  data: RawData
): void {
  try {
    const opened = connected.open(parseFrame(data));

    if (!opened) {
      closeUnauthorized(connected.socket);
      return;
    }

    connected.lastSeenAt = Date.now();

    if (isWebSocketPing(opened.body)) {
      connected.send({ kind: "pong" });
    }
  } catch {
    closeFailed(connected.socket);
  }
}

function sendWebSocketBody(
  deps: CompanionDeps,
  socket: WebSocket,
  devicePublicKey: string,
  body: SocketMessage
): void {
  if (socket.readyState !== WebSocket.OPEN) {
    return;
  }

  socket.send(
    JSON.stringify(
      deps.companionEnvelope.sealWebSocketEnvelope({
        body,
        devicePublicKey
      })
    )
  );
}

/** Undefined when the frame is not JSON. */
function parseFrame(data: RawData): unknown {
  try {
    return JSON.parse(webSocketDataToString(data)) as unknown;
  } catch {
    return undefined;
  }
}

function readWebSocketEnvelope(
  parsed: unknown
): { readonly ok: true; readonly value: EncryptedEnvelope } | { readonly ok: false } {
  if (typeof parsed !== "object" || parsed === null) {
    return { ok: false };
  }

  const envelope = parsed as Partial<EncryptedEnvelope>;

  if (
    envelope.v !== 1 ||
    typeof envelope.devicePk !== "string" ||
    typeof envelope.nonce !== "string" ||
    typeof envelope.box !== "string"
  ) {
    return { ok: false };
  }

  return {
    ok: true,
    value: {
      box: envelope.box,
      devicePk: envelope.devicePk,
      nonce: envelope.nonce,
      v: 1
    }
  };
}

function webSocketDataToString(data: RawData): string {
  if (Array.isArray(data)) {
    return Buffer.concat(data).toString("utf8");
  }

  if (data instanceof ArrayBuffer) {
    return Buffer.from(data).toString("utf8");
  }

  return Buffer.from(data).toString("utf8");
}

function isWebSocketPing(input: unknown): input is { readonly kind: "ping" } {
  return (
    typeof input === "object" &&
    input !== null &&
    (input as Record<string, unknown>).kind === "ping"
  );
}

function closeUnauthorized(socket: WebSocket): void {
  if (
    socket.readyState === WebSocket.OPEN ||
    socket.readyState === WebSocket.CONNECTING
  ) {
    socket.close(1008, "Unauthorized");
  }
}

/** For a failure of the desktop, such as a locked database. */
function closeFailed(socket: WebSocket): void {
  socket.close(1011, "Internal server error");
}

function closeWebSocketServer(server: WebSocketServer): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}

function closeHttpServer(server: HttpServer): Promise<void> {
  if (!server.listening) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
        return;
      }

      resolve();
    });
  });
}
