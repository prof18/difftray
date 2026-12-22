import {
  ENCODED_PUBLIC_KEY_LENGTH,
  decodeBase64Url,
  encodeBase64Url,
  openRequestV2,
  type CompanionErrorBody,
  type EncryptionPurpose,
  type OpenedRequestV2,
  type RequestV2,
  type ResponseV2
} from "@difftray/companion-protocol";
import type {
  CompanionDeviceRecord,
  CompanionMessageTimes,
  DifftrayStorage
} from "@difftray/storage";

import { companionError, type CompanionResponse } from "./api.js";
import {
  getOrCreateCompanionServerKeyPair,
  type CompanionDeviceContext
} from "./auth.js";
import { nodeNoiseCrypto } from "./node-noise-crypto.js";

const maxClockDifferenceMs = 5 * 60 * 1000;
// Covers the clock difference in both directions: a message that is 5 minutes ahead
// passes the clock check for 10 minutes.
const memoryTimeMs = 10 * 60 * 1000;
const defaultMemoryLimit = 10_000;

export type RefusalV2 = "clock" | "invalid" | "memory_full" | "repeated" | "revoked";

/** A message that decrypted. Every answer to it must go through `respond`. */
export type ExchangeV2 = {
  /** Null for pairing messages. */
  readonly device: CompanionDeviceContext | null;
  readonly devicePublicKey: string;
  readonly plaintext: Readonly<Record<string, unknown>>;
  readonly refusal: RefusalV2 | null;
  readonly respond: OpenedRequestV2["respond"];
};

export type CompanionEncryptionV2 = {
  /** Call it for a message without a refusal, before the message has any effect. */
  readonly accept: (exchange: ExchangeV2) => void;
  readonly isActiveDevice: (devicePublicKey: string) => boolean;
  /** For a later live event of the same exchange. */
  readonly markSeen: (device: CompanionDeviceContext) => void;
  /** Null for an unknown device, a message that does not decrypt, and after `stop`. */
  readonly open: (request: RequestV2, purpose: EncryptionPurpose) => ExchangeV2 | null;
  readonly sealResponse: (
    exchange: ExchangeV2,
    response: CompanionResponse
  ) => ResponseV2;
  readonly stop: () => void;
};

/**
 * The checks of encryption version 2. Create one per companion server: its memory of
 * messages is empty at first, so it refuses messages from before its creation. A phone
 * whose clock is ahead sends messages with a later time than that. For them, the storage
 * keeps the latest accepted time of the phone.
 */
export function createCompanionEncryptionV2(input: {
  readonly memoryLimit?: number;
  readonly now?: () => Date;
  readonly storage: DifftrayStorage;
}): CompanionEncryptionV2 {
  const { memoryLimit = defaultMemoryLimit, now = () => new Date(), storage } = input;
  const startedAt = now().getTime();
  // Read once, at the first message and so before this server saves a time. It stays as
  // it is until the next start, also when the storage drops a time.
  let timesBeforeStart: CompanionMessageTimes | undefined;
  let isStopped = false;
  // Arrival times by ephemeral key. Anybody can send pairing messages and a revoked
  // device can send any message, so neither shares a memory with paired devices.
  const memories = {
    paired: new Map<string, number>(),
    pairing: new Map<string, number>(),
    revoked: new Map<string, number>()
  };

  function findDevice(devicePublicKey: string): CompanionDeviceRecord | null {
    const canonicalKey = canonicalPublicKey(devicePublicKey);

    return canonicalKey === null
      ? null
      : storage.findCompanionDeviceByPublicKey(canonicalKey);
  }

  function refusalFor(
    timestamp: unknown,
    ephemeralPublicKey: Uint8Array,
    memory: Map<string, number>,
    latestBeforeStart: number
  ): RefusalV2 | null {
    const sentAt = typeof timestamp === "string" ? Date.parse(timestamp) : Number.NaN;
    const receivedAt = now().getTime();

    if (!Number.isFinite(sentAt)) {
      return "invalid";
    }

    if (
      Math.abs(receivedAt - sentAt) > maxClockDifferenceMs ||
      sentAt < startedAt ||
      sentAt <= latestBeforeStart
    ) {
      return "clock";
    }

    const key = encodeBase64Url(ephemeralPublicKey);

    if (Object.values(memories).some((known) => known.has(key))) {
      return "repeated";
    }

    forgetExpired(memory, receivedAt);

    if (memory.size >= memoryLimit) {
      return "memory_full";
    }

    memory.set(key, receivedAt);

    return null;
  }

  function saveFutureTime(deviceId: string, sentAt: number): void {
    const nowMs = now().getTime();
    const times = storage.getCompanionFutureMessageTimes();

    if (sentAt <= Math.max(nowMs, times[deviceId] ?? 0)) {
      return;
    }

    // The start check covers a time that has passed.
    const future = Object.entries(times).filter(([, time]) => time > nowMs);
    storage.setCompanionFutureMessageTimes({
      ...Object.fromEntries(future),
      [deviceId]: sentAt
    });
  }

  return {
    accept: ({ device, plaintext }) => {
      if (device) {
        saveFutureTime(device.deviceId, Date.parse(String(plaintext.ts)));
        storage.touchCompanionDeviceLastSeen(device.deviceId);
      }
    },
    isActiveDevice: (devicePublicKey) => {
      const device = findDevice(devicePublicKey);

      return device !== null && !device.revokedAt;
    },
    markSeen: ({ deviceId }) => storage.touchCompanionDeviceLastSeen(deviceId),
    open: (request, purpose) => {
      if (isStopped) {
        return null;
      }

      timesBeforeStart ??= storage.getCompanionFutureMessageTimes();
      const device = purpose === "pair" ? null : findDevice(request.devicePk);

      if (purpose !== "pair" && !device) {
        return null;
      }

      const opened = openRequestV2({
        crypto: nodeNoiseCrypto,
        purpose,
        request,
        serverKeyPair: getOrCreateCompanionServerKeyPair(storage)
      });

      if (!opened) {
        return null;
      }

      const plaintext = isRecord(opened.value) ? opened.value : {};
      const memory = !device
        ? memories.pairing
        : device.revokedAt
          ? memories.revoked
          : memories.paired;
      const refusal = refusalFor(
        plaintext.ts,
        opened.ephemeralPublicKey,
        memory,
        device ? (timesBeforeStart[device.id] ?? 0) : 0
      );

      return {
        device: device && { deviceId: device.id, devicePublicKey: device.publicKey },
        devicePublicKey: opened.devicePublicKey,
        plaintext,
        refusal: refusal ?? (device?.revokedAt ? "revoked" : null),
        respond: opened.respond
      };
    },
    sealResponse: (exchange, { body, status }) => {
      const { requestId } = exchange.plaintext;

      return exchange.respond({
        body,
        requestId: typeof requestId === "string" ? requestId : "",
        status,
        ts: now().toISOString()
      }).response;
    },
    stop: () => {
      isStopped = true;
    }
  };
}

export function refusalResponse(refusal: RefusalV2): {
  readonly body: CompanionErrorBody;
  readonly status: number;
} {
  switch (refusal) {
    case "clock":
      return {
        body: companionError(
          "unauthorized",
          "Check that the clocks on your phone and computer are correct"
        ),
        status: 401
      };
    case "invalid":
      return { body: companionError("bad_request", "Invalid request"), status: 400 };
    case "memory_full":
      return { body: companionError("bad_request", "Rate limit exceeded"), status: 429 };
    case "repeated":
      return { body: companionError("unauthorized", "Unauthorized"), status: 401 };
    case "revoked":
      return { body: companionError("forbidden", "Device was revoked"), status: 403 };
  }
}

/** Entries are in order of arrival, so the first valid one ends the search. */
function forgetExpired(memory: Map<string, number>, nowMs: number): void {
  for (const [key, receivedAt] of memory) {
    if (nowMs - receivedAt <= memoryTimeMs) {
      return;
    }

    memory.delete(key);
  }
}

/** Different base64url texts can stand for the same bytes. */
function canonicalPublicKey(input: string): string | null {
  if (input.length !== ENCODED_PUBLIC_KEY_LENGTH) {
    return null;
  }

  try {
    return encodeBase64Url(decodeBase64Url(input));
  } catch {
    return null;
  }
}

function isRecord(input: unknown): input is Record<string, unknown> {
  return typeof input === "object" && input !== null && !Array.isArray(input);
}
